# Marks card review

## TPO workflow

1. Open **Student Directory** and choose **Review marks cards** for one student. Scanning starts on demand. The directory does not download an entire batch of PDFs.
2. Compare the profile and extracted figures. Open the previews or download the originals to check identity, the latest cumulative grade, branch and backlogs. The scan cannot establish document authenticity.
3. If a profile or file needs correction, enter a specific note and choose **Request correction**. For a previously verified student, this also revokes the current approval. The student can refresh their profile to see the note, edit the record and save it for another review.
4. If the profile is correct, check the confirmation box and choose **Verify academics**. A mismatch or uncertain reading requires a written explanation before approval. Verification notes are private to approved TPOs. Missing cards and missing required marks block approval in this workflow.

A change to either school percentage, a marks card, USN, CGPA, backlogs or the effective branch clears the current decision. The database checks the reviewed values, file links and prior decision again under a row lock. Reopen the record if another person changed it. Existing approvals are preserved during installation.

## Extraction and privacy

PDF.js renders the original pages in the browser. Tesseract reads pages without a usable text summary using the English model. The application serves the model and workers locally. It uses the existing private student document permissions and sends no PDFs to an AI service. The private decision log stores numeric comparisons, extraction methods, reviewer, timestamp, outcome and note. It does not store PDF copies or OCR transcripts.

The school comparison uses an explicitly labelled percentage or an obtained/maximum total rounded to two decimals. Degree comparisons use CGPA on a 10-point scale. Multiple different scores, low confidence, unreadable scans, unsupported layouts, encrypted PDFs and documents over 12 pages need manual review. The existing 5 MB upload limit applies. OCR results are advisory and never write student marks.

## Development checks

Apply the academic document verification migration to staging before testing. Use `npm run dev` or `npm run build` to prepare the ignored assets under `public/ocr`. If invoking Next.js directly, run `node scripts/prepare-ocr.mjs` first.

Run `node --test tests/academic-ocr.test.mjs`, then run `supabase/tests/academic_document_verification.sql` and `supabase/tests/portal_access.sql` in staging. Both SQL scripts roll back. With test accounts, check an image-only total, an incorrect school percentage, a degree PDF with both SGPA and CGPA, a correction, a second review and a concurrent PDF replacement. Use synthetic records only for these checks.
