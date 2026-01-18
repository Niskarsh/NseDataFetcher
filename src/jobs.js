export const jobs = new Map();

export function createJob(type, payload) {
  const job_id = `job_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  jobs.set(job_id, { ok: true, status: "queued", type, payload, created_at: new Date().toISOString() });
  return job_id;
}

export function setJobRunning(job_id) {
  const j = jobs.get(job_id);
  if (!j) return;
  j.status = "running";
  j.started_at = new Date().toISOString();
}

export function setJobDone(job_id, result) {
  const j = jobs.get(job_id);
  if (!j) return;
  j.status = "done";
  j.result = result;
  j.finished_at = new Date().toISOString();
}

export function setJobError(job_id, error) {
  const j = jobs.get(job_id);
  if (!j) return;
  j.status = "error";
  j.error = String(error?.message || error);
  j.finished_at = new Date().toISOString();
}
