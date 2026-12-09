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

test('backfills email and domain suppressions, repeat migration retains acknowledgement',async()=>{
 const fs=await import('node:fs');const env=makeEnv();
 env.DB.db.exec('DROP TRIGGER sync_mail_suppress_insert; DROP TRIGGER sync_mail_suppress_update; DROP TRIGGER sync_dnc_insert; DROP TRIGGER sync_dnc_update; DROP TABLE coordination_suppression_outbox');
 env.DB.db.exec("INSERT INTO mail_suppress VALUES ('old@example.test','bounced','x'); INSERT INTO dnc VALUES ('example.test','owner','x')");
 const migration=fs.readFileSync(new URL('../migrations/0001_coordination_suppression_outbox.sql',import.meta.url),'utf8');env.DB.db.exec(migration);
 const {flushSuppressions}=await import('../src/suppression-sync.js');const calls=[];
 assert.equal(await flushSuppressions(env.DB,async(op,data)=>{calls.push(data);return true}),true);
 assert.ok(calls.some(x=>x.recipient==='old@example.test' && x.reason==='bounced'));
 assert.ok(calls.some(x=>x.domain==='example.test' && x.reason==='opt-out'));
 env.DB.db.exec(migration);
 assert.equal(env.DB.one('SELECT COUNT(*) n FROM coordination_suppression_outbox WHERE revision>acknowledged_revision').n,0);
});

test('failed or incomplete suppression propagation holds queue exactly as it was',async()=>{
 for(const mode of ['denied','overflow','missing']){
  const env=makeEnv(),sent=armMail(env);const id=await enqueue(env,{to:'one@example.test',subject:'s',body:'b',kind:'first'});
  if(mode==='missing')env.DB.db.exec('DROP TABLE coordination_suppression_outbox');
  else for(let i=0;i<(mode==='overflow'?9:1);i++)env.DB.db.prepare('INSERT INTO dnc VALUES (?,?,?)').run(`u${i}@elsewhere.test`,'owner','x');
  env.MAIL_COORDINATOR_TEST=async op=>mode!=='denied'||op!=='suppress';
  const before=env.DB.one('SELECT * FROM outbox WHERE id=?',id);
  assert.equal((await processOutbox(env)).reason,'suppression synchronization pending');
  assert.deepEqual(env.DB.one('SELECT * FROM outbox WHERE id=?',id),before);assert.equal(sent.length,0);
 }
});

test('changed suppression revision during network call remains pending',async()=>{
 const env=makeEnv();env.DB.db.exec("INSERT INTO mail_suppress VALUES ('one@example.test','unsubscribed','x')");
 const {flushSuppressions}=await import('../src/suppression-sync.js');
 assert.equal(await flushSuppressions(env.DB,async()=>{env.DB.db.exec("UPDATE mail_suppress SET reason='bounced' WHERE email='one@example.test'");return true}),false);
 assert.equal(env.DB.one('SELECT revision-acknowledged_revision n FROM coordination_suppression_outbox').n,2);
 assert.equal(await flushSuppressions(env.DB,async()=>true),true);
});

test('stop, domain DNC or changed queue state during consume prevents send without erasing stop',async()=>{
 for(const type of ['email','domain','row']){
  const env=makeEnv(),sent=armMail(env);const id=await enqueue(env,{to:'one@example.test',subject:'s',body:'b',kind:'first'});
  env.MAIL_COORDINATOR_TEST=async op=>{if(op==='consume'){
    if(type==='email')env.DB.db.exec("INSERT INTO mail_suppress VALUES ('one@example.test','unsubscribed','x')");
    if(type==='domain')env.DB.db.exec("INSERT INTO dnc VALUES ('example.test','owner','x')");
    if(type==='row')env.DB.db.prepare("UPDATE outbox SET status='failed',error='stopped' WHERE id=?").run(id);
   }return true};
  const {isBlocked}=await import('../src/outreach.js');
  await processOutbox(env,{isBlocked:email=>isBlocked(env.DB,email)});
  assert.equal(sent.length,0);
  assert.equal(env.DB.one('SELECT status FROM outbox WHERE id=?',id).status,type==='row'?'failed':'queued');
 }
});

test('concurrent send attempts claim a single row at most once',async()=>{
 const env=makeEnv(),sent=armMail(env);await enqueue(env,{to:'one@example.test',subject:'s',body:'b',kind:'first'});
 let reserves=0,release;const gate=new Promise(r=>release=r);
 env.MAIL_COORDINATOR_TEST=async op=>{if(op==='reserve'){if(++reserves===2)release();await gate;}return true};
 await Promise.all([processOutbox(env),processOutbox(env)]);assert.equal(sent.length,1);
});

test('post-acceptance database error quarantines row and does not retry',async()=>{
 const env=makeEnv(),sent=armMail(env),id=await enqueue(env,{to:'one@example.test',subject:'s',body:'b',kind:'first'});
 const old=env.DB.prepare.bind(env.DB);let once=true;
 env.DB.prepare=sql=>{if(once&&sql.startsWith("UPDATE outbox SET status = 'sent'")){once=false;throw Error('synthetic db error')}return old(sql)};
 await processOutbox(env);assert.equal(env.DB.one('SELECT status FROM outbox WHERE id=?',id).status,'uncertain');
 await processOutbox(env);assert.equal(sent.length,1);
});
