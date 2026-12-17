const EM_DASH = /\s*\u2014\s*/;

/** Splits a resume.json job's title into company and role, and its duration into start and end, at the em dash. */
export const splitResumeJob = <Job extends { title: string; duration: string }>(
  job: Job,
) => {
  const [company = job.title, role] = job.title.split(EM_DASH);
  const [start = job.duration, end = ""] = job.duration.split(EM_DASH);
  return { ...job, company, role: role ?? company, start, end };
};
