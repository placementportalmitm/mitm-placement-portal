// Run against staging-demo.mjs --voice, with its temporary student and local preview.
// Browser speech doubles. Add --device with a synthetic WAV to exercise the real local decoder.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const { chromium } = createRequire(import.meta.url)(process.env.RECRUVIA_PLAYWRIGHT_PATH || "playwright");
const dir = "supabase/local-exports/phase6/voice/";
const { interview } = JSON.parse(readFileSync(dir + "accounts.json", "utf8"));
const origin = "http://127.0.0.1:3217";
const project = "anonuecqvezwckbrriap.supabase.co";
const device = process.argv.includes("--device");
const fixture = resolve(dir, "synthetic.wav");
if (device) assert.equal(readFileSync(fixture).toString("ascii", 0, 4), "RIFF");
const browser = await chromium.launch({ channel: "chrome", headless: true, args: device ? [
    "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--use-file-for-fake-audio-capture=" + fixture,
] : [] });
const page = await browser.newPage({ viewport: { width: 1360, height: 960 }, serviceWorkers: "block" });
const hr = process.argv.includes("--hr");
const prefix = hr ? "hr-" : "technical-";
const dialog = page.locator("dialog[aria-labelledby=practice-title]");
const button = (name, scope = dialog) => scope.getByRole("button", { name, exact: true });
const click = name => button(name).click();
const answer = dialog.locator("#practice-answer");
const errors = [];
const calls = [];
const first = hr ? "I organized a class project and assigned tasks to three teammates." :
    "I would use EXPLAIN ANALYZE in staging and check the join plan for expensive scans.";
const clarification = hr ? "I paired with the teammate to agree on milestones. We delivered two days early." :
    "I would test an index on the join key and compare actual rows, latency and storage overhead with the original plan.";
const revised = hr ? "For our class dashboard, a teammate wanted to rush an uncertain report. I asked the users which figures mattered, demonstrated two conflicting totals and agreed on a baseline." :
    "I would first group by the expected business key with HAVING COUNT(*) > 1 and compare row counts before and after each join to catch duplicates and missing IDs.";
const reflection = hr ? "We corrected both totals before delivery. I learned to check the goal with users before implementing a solution." :
    "Before shipping I would verify the corrected totals against a small control sample and compare the query plan and latency to balance accuracy with cost.";
let interrupt = true;
let simulateLimit = true;
let saved = 0;
page.setDefaultTimeout(22000);
page.on("pageerror", error => errors.push(error.name));
page.on("response", res => {
    if (res.url().endsWith("/api/mock-interview")) console.log("Interview response", res.status());
});
await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin && url.origin !== "https://" + project) return route.abort();
    if (request.method() === "POST" && url.pathname === "/api/mock-interview") {
        const input = request.postDataJSON();
        assert.equal(request.headers()["content-type"], "application/json");
        assert.equal("audio" in input, false);
        if (input.action === "followup") {
            assert.equal(input.index, 0);
            assert.equal(input.answer, first);
            assert.equal("answers" in input, false);
            if (interrupt) {
                interrupt = false;
                return route.abort();
            }
        }
        if (input.action === "review") {
            assert.ok(input.answers[0].startsWith(first + "\n\nFollow-up prompt: "));
            assert.ok(input.answers[0].endsWith(clarification));
            assert.equal(input.answers.length, 3);
        }
        if (input.action === "retry" && simulateLimit) {
            simulateLimit = false;
            return route.fulfill({ status: 429, json: { error: "Your AI usage limit was reached. Try again later." } });
        }
        calls.push(input.action);
    }
    if (request.method() === "POST" && url.pathname.endsWith("/rpc/mock_interview")) {
        const data = request.postDataJSON();
        if (data.p_action === "save" || data.p_action === "retry") {
            assert.doesNotMatch(JSON.stringify(data), /"(audio|answer|transcript)"\s*:/);
            saved++;
        }
    }
    return route.continue();
});

await page.addInitScript(() => {
    window.voice = { spoken: [], starts: 0, aborts: 0, cancels: 0 };
    const state = window.voice;
    class Speech {
        start() { state.engine = this; state.starts++; this.onstart(); }
        stop() { this.onend(); }
        abort() { state.aborts++; }
    }
    state.recognizer = Speech;
    for (const key of ["SpeechRecognition", "webkitSpeechRecognition"]) {
        Object.defineProperty(window, key, { configurable: true, value: Speech });
    }
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: {
        speak: text => state.spoken.push(text.text),
        cancel: () => state.cancels++,
    } });
});
async function say(parts) {
    await page.evaluate(words => window.voice.engine.onresult({ results: words.map(([transcript, isFinal]) =>
        Object.assign([{ transcript }], { isFinal })) }), parts);
}
async function draftIs(value) {
    await page.waitForFunction(expected => document.querySelector("#practice-answer")?.value === expected, value);
}
async function screenshot(file, width, height) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: dir + prefix + file + ".png", animations: "disabled" });
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "Dialog overflow " + file);
}
async function heard() {
    await button("Stop playback").waitFor({ timeout: 58000 });
    const spoken = await page.evaluate(() => window.voice.spoken.at(-1));
    assert.equal(spoken, await dialog.locator("#practice-question").textContent());
    return spoken;
}
try {
    await page.goto(origin + "/login");
    const email = page.getByLabel("Email address", { exact: true });
    await email.click();
    await email.fill(interview.email);
    await page.locator("input[type=password]").fill(interview.password);
    await button("Log in", page).click();
    await page.waitForURL(origin + "/student");
    await button("AI agents", page).click();
    const picker = page.getByRole("dialog", { name: "AI preparation" });
    await button("Mock interview", picker).click();
    await picker.getByRole("button", { name: /North Labs Demo/ }).first().click();
    if (hr) await click("HR");
    await dialog.getByLabel("Read questions aloud").check();
    await click("Start interview");
    const original = await heard();
    assert.equal(await page.evaluate(() => window.voice.starts), 0);
    await click("Stop playback");
    await button("Use device mic").waitFor();
    await click("Switch to browser speech");
    await click("Play question");
    await click("Use mic");
    assert.equal(await page.evaluate(() => window.voice.cancels), 2);
    await say([["Draft", false]]);
    await draftIs("Draft");
    const [head, ...tail] = first.split(" ");
    await say([[head, true], ["uncertain", false]]);
    await say([[head, true], [tail.join(" "), false]]);
    await draftIs(first);
    await dialog.getByRole("timer").waitFor();
    assert.ok(await answer.evaluate(el => el.readOnly));
    assert.ok(await button("Next question").isDisabled());
    assert.ok(await button("Ask follow-up").isDisabled());
    await screenshot("listening", 1360, 960);
    await say([[head, true], [tail.join(" "), true]]);
    await click("Stop mic");
    await say([["late event", true]]);
    assert.equal(await answer.inputValue(), first);
    await answer.fill(first + " My correction.");
    await click("Use mic");
    await say([["Extra detail", true]]);
    await draftIs(first + " My correction. Extra detail");
    await page.evaluate(() => window.voice.engine.onerror({ error: "network" }));
    await dialog.getByText(/Browser speech couldn’t connect/).waitFor();
    await button("Use device mic").waitFor();
    assert.equal(await answer.inputValue(), first + " My correction. Extra detail");
    if (device) {
        // Reproduce a browser that starts listening and silently returns no words.
        await click("Switch to browser speech");
        await click("Use mic");
        await say([["", false]]);
        await dialog.getByText(/Browser speech returned no words/).waitFor();
        assert.equal(await answer.inputValue(), first + " My correction. Extra detail");
        await page.evaluate(() => {
            const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
            window.voice.silent = true;
            navigator.mediaDevices.getUserMedia = async options => {
                window.voice.input = await capture(options);
                window.voice.constraints = options.audio;
                if (window.voice.silent) window.voice.input.getAudioTracks()[0].enabled = false;
                return window.voice.input;
            };
        });
        await click("Use device mic");
        await dialog.getByText(/^Listening/).waitFor({ timeout: 125000 });
        await dialog.getByText(/No mic signal/).waitFor();
        assert.equal(await dialog.locator("progress").evaluate(el => el.value), 0);
        await click("Stop mic");
        await button("Use device mic").waitFor();
        assert.equal(await answer.inputValue(), first + " My correction. Extra detail");
        assert.ok(await page.evaluate(() => window.voice.input.getTracks().every(t => t.readyState === "ended")));
        await page.evaluate(() => { window.voice.silent = false; });
        const picker = dialog.getByRole("combobox", { name: "Microphone" });
        const input = await picker.locator("option").last().getAttribute("value");
        assert.ok(input);
        await picker.selectOption(input);
        await click("Use device mic");
        await dialog.getByText(/^Listening/).waitFor();
        assert.equal(await page.evaluate(() => window.voice.constraints.deviceId.exact), input);
        await page.waitForFunction(() => document.querySelector("dialog progress[aria-label='Microphone input level']")?.value > 0);
        console.log("PASS · stalled browser, muted input, device change and input meter");
        await page.waitForFunction(() => /check the data|compare the results|work(ed)? together/i.test(
            document.querySelector("#practice-answer").value.split("Extra detail").at(-1)));
        await click("Stop mic");
        await button("Use device mic").waitFor();
        assert.ok((await answer.inputValue()).startsWith(first + " My correction. Extra detail "));
        assert.ok(await answer.isEditable());
        assert.ok(await page.evaluate(() => window.voice.input.getAudioTracks().every(t => t.readyState === "ended")));
        console.log("PASS · on-device speech recognition from a synthetic microphone");
    }
    await click("Switch to browser speech");
    await answer.fill(first + " My correction.");
    await click("Use mic");
    await page.evaluate(() => window.voice.engine.onerror({ error: "not-allowed" }));
    await dialog.getByText(/Microphone access was denied/).waitFor();
    assert.equal(await answer.inputValue(), first + " My correction.");
    assert.deepEqual(calls, ["start"]);
    await answer.fill(first);
    await click("Ask follow-up");
    await dialog.getByRole("alert").waitFor();
    assert.equal(await answer.inputValue(), first);
    await click("Ask follow-up");
    const adaptive = await heard();
    assert.notEqual(original, adaptive);
    assert.equal(await answer.inputValue(), "");
    await click("Use mic");
    await say([[clarification, true]]);
    await draftIs(clarification);
    await click("Stop mic");
    await screenshot("follow-up", 390, 844);
    await click("Next question");
    await heard();
    await click("Previous");
    assert.equal(await heard(), adaptive);
    assert.equal(await answer.inputValue(), clarification);
    await click("Next question");
    await heard();
    await click("Use mic");
    await say([["My draft", false]]);
    await draftIs("My draft");
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await button("Use mic").waitFor();
    assert.equal(await answer.inputValue(), "My draft");
    assert.ok(await answer.isEditable());
    await answer.fill(hr ? "I asked a teammate for feedback and documented the handover." : "I would test nulls and duplicates before reporting.");
    await page.evaluate(() => {
        delete window.SpeechRecognition;
        delete window.webkitSpeechRecognition;
    });
    await click("Next question");
    await heard();
    await button("Use device mic").waitFor();
    assert.ok(await answer.isEditable());
    await answer.fill(hr ? "I failed to update a client. I apologized and shared weekly updates to restore trust." :
        "I would check an index using the query plan and compare latency with storage costs.");
    await screenshot("typing", 360, 800);
    await page.evaluate(() => {
        Object.defineProperty(window, "webkitSpeechRecognition", { value: window.voice.recognizer });
    });
    await click("Get feedback");
    await button("Revise answer").waitFor({ timeout: 58000 });
    await dialog.getByText(hr ? "Own actions" : "Accuracy", { exact: true }).waitFor();
    const firstReview = dialog.getByRole("group", { name: "Review a question" }).getByRole("button").first();
    await firstReview.click();
    await dialog.locator("article h4").filter({ hasText: original }).waitFor();
    await screenshot("feedback", 1360, 960);
    await click("Revise answer");
    await button("Stop playback").waitFor();
    assert.equal(await dialog.locator("#practice-revision").inputValue(), first + "\n\n" + clarification);
    assert.ok(await button("Review revision").isDisabled());
    assert.equal(await page.evaluate(() => window.voice.spoken.at(-1)), await dialog.locator("#practice-probe").textContent());
    await dialog.locator("#practice-revision").fill(revised);
    await click("Use mic");
    await say([[reflection, true]]);
    await page.waitForFunction(expected => document.querySelector("#practice-revision")?.value === expected, revised + " " + reflection);
    await click("Stop mic");
    await click("Review revision");
    await dialog.getByRole("alert").filter({ hasText: "AI usage limit" }).waitFor();
    assert.equal(await dialog.locator("#practice-revision").inputValue(), revised + " " + reflection);
    await click("Review revision");
    const comparison = dialog.getByText(/First answer .*Revision /);
    await comparison.waitFor({ timeout: 58000 });
    const score = await comparison.textContent();
    await screenshot("comparison", 1360, 960);
    await click("Back to progress");
    await dialog.getByRole("button", { name: /Review →/ }).first().click();
    await firstReview.click();
    await comparison.waitFor();
    assert.equal(await comparison.textContent(), score);
    assert.equal(await dialog.getByText("Your original answer").count(), 0);
    assert.equal(saved, 2);
    assert.deepEqual(calls, ["start", "followup", "review", "retry"]);
    assert.deepEqual(errors, []);
    console.log("PASS", prefix, "simulated speech, denied permission, pagehide, retry, typed fallback, signed follow-up, feedback and history", score);
} catch (error) {
    await page.screenshot({ path: dir + prefix + "error.png" });
    console.log("Page", new URL(page.url()).pathname, "Calls", calls, "Errors", errors,
        "Notice", await dialog.getByRole("alert").allTextContents());
    throw error;
} finally {
    await browser.close();
}
