// Bidfold-owned durable suppression feed. No automatic global unsuppression.
const reasonOf = reason => ({'reply_stop':'reply-stop','reply-stop':'reply-stop',
 'bounced':'bounced','undeliverable':'undeliverable'}[reason] || 'opt-out');
export async function hasPendingSuppressions(db) {
 return !!(await db.prepare('SELECT 1 AS pending FROM coordination_suppression_outbox WHERE revision > acknowledged_revision LIMIT 1').first());
}
export async function flushSuppressions(db, coordinator, limit=8) {
 if (!coordinator) return false;
 try {
  const {results}=await db.prepare('SELECT target,reason,revision FROM coordination_suppression_outbox WHERE revision > acknowledged_revision ORDER BY target LIMIT ?').bind(limit).all();
  if (!Array.isArray(results)) return false;
  for(const row of results) {
   if(typeof row.target!=='string' || !row.target || row.target !== row.target.trim())return false;
   const target = row.target.includes('@') ? {recipient:row.target} : {domain:row.target};
   if(!(await coordinator('suppress',{...target,reason:reasonOf(row.reason)})))return false;
   await db.prepare('UPDATE coordination_suppression_outbox SET acknowledged_revision=? WHERE target=? AND revision=?').bind(row.revision,row.target,row.revision).run();
  }
  return !(await hasPendingSuppressions(db));
 } catch {return false;}
}
