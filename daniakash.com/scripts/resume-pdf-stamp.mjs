/**
 * The resume PDF is committed, so the build checks it was made from the current resume.json.
 * `pnpm resume:pdf` writes the hash of resume.json to the stamp file; `checkResumePdf` compares.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const resumeJson = fileURLToPath(
  new URL("../src/content/resume/resume.json", import.meta.url),
);
export const stampFile = fileURLToPath(
  new URL("../src/content/resume/resume.pdf.sha256", import.meta.url),
);

export const resumeHash = () =>
  createHash("sha256").update(readFileSync(resumeJson)).digest("hex");

const readStamp = () => {
  try {
    return readFileSync(stampFile, "utf8").trim();
  } catch {
    return "";
  }
};

export const checkResumePdf = () => readStamp() === resumeHash();
