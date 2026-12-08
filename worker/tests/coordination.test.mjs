import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, armMail } from './helpers.mjs';
import { enqueue, processOutbox } from '../src/mail.js';
import { coordinationClient } from '../src/coordination.js';

test('missing coordinator leaves queued and stale sending rows unchanged, with no SMTP',async()=>{
 const env=makeEnv();const sent=armMail(env);delete env.MAIL_COORDINATOR_TEST;
 const id=await enqueue(env,{to:'one@example.test',subject:'s',body:'b',kind:'first'});
 env.DB.db.exec("INSERT INTO outbox(to_email,subject,body,kind,status,attempts,created_at) VALUES ('other@example.test','s','b','first','sending',1,'2000-01-01T00:00:00Z')");
 const before=env.DB.rows('SELECT * FROM outbox ORDER BY id');
 const r=await processOutbox(env);
 assert.match(r.reason,/coordination unavailable/);assert.equal(sent.length,0);
 assert.deepEqual(env.DB.rows('SELECT * FROM outbox ORDER BY id'),before);assert.ok(id);
});
for(const denied of ['reserve','consume']) test(`${denied} denial preserves queued row and never opens SMTP`,async()=>{
 const env=makeEnv(),sent=armMail(env);const ops=[];
 env.MAIL_COORDINATOR_TEST=async op=>{ops.push(op);return op!==denied};
 const id=await enqueue(env,{to:'one@example.test',subject:'s',body:'b',kind:'first'});
 const before=env.DB.one('SELECT * FROM outbox WHERE id=?',id);
 await processOutbox(env);
 assert.deepEqual(env.DB.one('SELECT * FROM outbox WHERE id=?',id),before);
 assert.equal(sent.length,0);assert.ok(ops.includes(denied));
});
test('a transport outcome that might have been accepted is quarantined, never automatically retried',async()=>{
 const env=makeEnv();armMail(env);let sends=0;
 env.MAIL_TEST_OPEN=async()=>({async send(){sends++;throw Error('connection lost after DATA')},async quit(){}});
 const id=await enqueue(env,{to:'one@example.test',subject:'s',body:'b',kind:'first'});
 await processOutbox(env);assert.equal(env.DB.one('SELECT status FROM outbox WHERE id=?',id).status,'uncertain');
 await processOutbox(env);assert.equal(sends,1);
});
test('coordinator client rejects unsafe URLs, malformed output, timeouts and redirects',async()=>{
 const token='x'.repeat(64);const root='https://coldcode-mail-coordinator.proofhand-test.workers.dev/';
 for(const url of ['http://coldcode-mail-coordinator.proofhand-test.workers.dev/','https://bad.example/','https://coldcode-mail-coordinator.proofhand-test.workers.dev/route','https://user@coldcode-mail-coordinator.proofhand-test.workers.dev/'])
  assert.equal(coordinationClient({MAIL_COORDINATOR_URL:url,MAIL_COORDINATOR_TOKEN:token}),null);
 assert.equal(coordinationClient({MAIL_COORDINATOR_URL:root,MAIL_COORDINATOR_TOKEN:'short'}),null);
 let seen;
 const client=coordinationClient({MAIL_COORDINATOR_URL:root,MAIL_COORDINATOR_TOKEN:token},async (url,init)=>{seen={url,init};return new Response(JSON.stringify({ok:true,authorized:true}),{status:200})});
 assert.equal(await client('reserve',{request_id:'synthetic'}),true);assert.equal(seen.init.redirect,'error');
 assert.equal(seen.url.origin,new URL(root).origin);
 const broken=coordinationClient({MAIL_COORDINATOR_URL:root,MAIL_COORDINATOR_TOKEN:token},async()=>{throw Error('timeout')});
 assert.equal(await broken('consume',{request_id:'synthetic'}),false);
 const malformed=coordinationClient({MAIL_COORDINATOR_URL:root,MAIL_COORDINATOR_TOKEN:token},async()=>new Response('{}',{status:200}));
 assert.equal(await malformed('reserve',{}),false);
});
