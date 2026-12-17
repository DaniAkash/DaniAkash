import { checkResumePdf } from "./resume-pdf-stamp.mjs";

if (!checkResumePdf()) {
  process.stderr.write(
    "resume.json changed since the resume PDF was made. Start `pnpm dev`, run `pnpm resume:pdf`, and commit public/dani-akash-resume.pdf with src/content/resume/resume.pdf.sha256.\n",
  );
  process.exit(1);
}
