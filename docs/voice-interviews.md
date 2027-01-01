# Phase 7.2 · Voice mock interviews

## How to practise

1. In the student portal, open **AI agents → Mock interview**. Choose a drive you applied to.
2. Choose **Technical** or **HR**. Enable **Read questions aloud** if you want automatic playback, then start the interview. Use **Play question** to replay a prompt.
3. Tap **Use device mic** and allow microphone access. Speak in English when the input meter appears. Words should appear in **Your answer** while you speak. Stop the mic to correct the draft or dictate more. Each turn lasts up to 90 seconds. You can also type.
4. **Ask follow-up** sends the current answer to Gemini. Review the follow-up, answer it, or skip it to return to your first answer. You can also go straight to the next question. The three main questions keep their original weights.
5. Choose **Get feedback**. Check the rubric for each question. Select **Revise answer** to practise the weakest area and compare the two scores. Only your own words are copied into the revision editor. While the draft is available, the editor checks for a change beyond spacing, case and basic punctuation. A round reopened from history starts with a blank answer because the draft is no longer available.

## When no words appear

- If the input meter stays flat, check the hardware mute switch and system input volume. Stop the mic, select another **Microphone** if available, and tap **Use device mic** again. The browser may only show device names after the first permission grant.
- A moving meter means audio is reaching the page. Try a complete sentence, pause briefly and stop to finish the transcript. If no words appear, try **Switch to browser speech** or use keyboard dictation. Browser speech may send audio to its provider.
- When browser speech starts without returning words for nine seconds, Recruvia requests any final words and offers device dictation if supported. Speak again after switching. The earlier audio cannot be replayed.

## Data and access

- Gemini writes the questions. The browser handles speech synthesis and English (India) dictation. [Browser recognition support varies](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition). A browser may process speech through its provider. Use HTTPS or localhost. Typing works without voice support or permission.
- Device dictation uses a [Vosk English model](https://alphacephei.com/vosk/models) and [vosk-browser](https://github.com/ccoreilly/vosk-browser). The portal serves about 48 MB of assets on first use. Recognition runs locally in a worker. Use a recent browser with microphone permissions, WebAssembly, AudioWorklet and IndexedDB. Check names, numbers and technical terms before sending.
- The npm prebuild and predev steps prepare the model and licence notices. On a fresh build the script downloads the official ZIP, verifies its pinned checksum and repackages the model for the browser. Reuse the cached ZIP in `node_modules/.cache/recruvia` for repeat builds.
- No audio is uploaded to Recruvia. A microphone tap stops playback. Changing tabs, closing the interview, ending a turn or reaching the time limit stops recognition. Late results from old turns are ignored.
- Interim text stays in the draft. The student chooses when to send an answer for a follow-up, full feedback or revision. Review the text first and omit private information. The portal saves coaching feedback, which can reference the answer. It has no audio or transcript column.
- The follow-up route checks authentication, the signed question set, application ownership and the existing interview limits. It uses the interview review budget and requests one short question. No additional embedding is needed. If generation fails, the student can continue with the original text.
- Grading uses the existing rubric for both input modes. The coach is instructed to ignore fillers and dictation formatting. It does not score accent, tone or speaking speed. Each graded answer has a 2,000-character limit. The optional follow-up reserves space for a prompt and clarification.
- No database migration, new environment variable or audio storage bucket is required.

## Staging verification

Use the existing isolated staging demo workflow with `--voice` for setup, upload, build, preview and cleanup. The test scripts require the fictional student, the North Labs Demo application and a local staging preview at `127.0.0.1:3217`. Run `node scripts/staging-voice.mjs` and `node scripts/staging-voice.mjs --hr` separately. Leave at least a minute between runs for the student's AI quota to refresh. Use the project's Playwright installation or set `RECRUVIA_PLAYWRIGHT_PATH`. These tests use real Gemini requests and count toward quota. Keep generated manifests, credentials and SQL out of Git.

- Unit tests cover interim and final transcripts, character limits, signed sessions, response validation, prompt scope and clarification assembly.
- The browser tests simulate speech events. They check spoken text, replay, dictation, interruption, permission denial, an unavailable speech service, recovery after a failed follow-up, question navigation, typed fallback, mobile layout, rubric feedback and review history.
- For the decoder test, save a synthetic mono PCM WAV named `synthetic.wav` under the ignored `supabase/local-exports/phase6/voice/` folder. Include the sentence “I would check the data and compare the results. We worked together to solve the problem.” Add `--device` to the staging browser test. It simulates a browser service returning no words, disables the input track to verify the silence warning, then switches microphones and checks the meter and the actual decoded text in the answer field.
- Before a wider release, test audible playback and real microphone accuracy on a phone and laptop. Check a quiet room and background noise, numbers, technical terms, changing tabs, stopping and revoking permission. Verify that a correction is reflected in the submitted text. Use fictional examples.
