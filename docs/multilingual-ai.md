# Phase 7.3 · English and Kannada AI assistance

Students can select **English** or **ಕನ್ನಡ** in Ask Recruvia, Career guidance, the AI agents picker and Skill gaps. English is the default. The choice is scoped to one student in the current browser. If browser storage is unavailable, it lasts until the student dashboard unmounts.

## Student walkthrough

1. Open **Ask Recruvia**, choose **ಕನ್ನಡ** and ask **ನನ್ನ ಅರ್ಜಿಗಳು**. Check that the application status matches My Applications. Ask **ನನ್ನ ಅರ್ಹತೆ ಪರಿಶೀಲಿಸಿ**, choose a drive and follow up with **ಕೊನೆಯ ದಿನಾಂಕ ಯಾವಾಗ?**
2. Ask **ಆಫರ್ ಸ್ವೀಕರಿಸಿದ ನಂತರ ಮತ್ತೆ ಅರ್ಜಿ ಸಲ್ಲಿಸಬಹುದೇ?** and **ಅದನ್ನು ನಿರಾಕರಿಸಿದರೆ ಏನಾಗುತ್ತದೆ?** Compare both answers with the original offer rule. Each Kannada gloss is keyed to the full source text. When an edited rule has no matching translation, students see an unavailable notice and the original. Update the matching text and Kannada copy in `src/lib/kannada.ts` after checking a new publication.
3. Ask **ವೃತ್ತಿ ಮಾರ್ಗದರ್ಶನ**. Choose a programme interest or enter **ದತ್ತಾಂಶ ವಿಶ್ಲೇಷಣೆ**. Generate three paths and inspect the steps and outcomes. Reopen the guide in English. The interface changes language while the saved advice and completed milestones stay intact.
4. Open **AI agents → Skill gaps**. Choose a drive, inspect today's practice and generate notes for one skill in both languages. Check the downloaded text. Start a quiz, select an answer, switch languages and confirm the selection stays checked. An active quiz stays in its original language through submission.
5. In a new plan, check that the selected skills and time budget still match the profile and role. Confirm replacement only if you intend to reset the existing checklist.

## Implementation and test scope

- Personal dashboard lookups stay in the portal. Published policy questions can use bilingual retrieval. Gemini selects source IDs and the app displays the current citations.
- The career and study APIs accept `x-recruvia-language` with `en` or `kn`. Omitting the header selects English. The instruction is part of the model request and its cache key. The browser also keys notes by language. Script checks guard generated prose before saving. They cannot establish translation quality or factual accuracy.
- No new database objects or credentials are needed. External course titles, company names, technical terms and uploaded content can remain in their source language.
- Run `npm test` and `npm run typecheck`. With the preconfigured fictional classroom cohort, run `node scripts/staging-demo.mjs build --voice` followed by `node scripts/staging-demo.mjs preview --voice`. The existing voice fixture provides a fictional student with drive access.
- In another terminal, run `node scripts/staging-language.mjs --generate` to exercise real Gemini calls. This can consume quota and saves missing work for the staging student. The script waits once if the one-minute learning request limit is reached. Run `node scripts/staging-language-ui.mjs` with Playwright and Chrome available. Set `RECRUVIA_PLAYWRIGHT_PATH` to the Playwright package directory if installed separately.
- Before release, have a fluent Kannada reviewer compare the six glosses to the TPO rules and check examples of technical and non-technical content. Check Kannada font rendering and keyboard entry on physical phones.
