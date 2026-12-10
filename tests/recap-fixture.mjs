import { createHmac, randomBytes } from "node:crypto";
import source from "../components/meetstream_ai/sources/transcript-ready/transcript-ready.mjs";
import action from "../components/meetstream_ai/actions/get-meeting-summary/get-meeting-summary.mjs";
import delivery from "../examples/save-summary.mjs";

// A synthetic, account-free run through the same source, action and delivery step used in Pipedream.
export async function runRecapFixture() {
  const event = {
    event: "transcription.processed", bot_event: "transcription.processed",
    bot_id: "example-bot", transcript_id: "example-transcript", event_id: "example-event",
    timestamp: new Date().toISOString(),
  };
  const signingSecret = randomBytes(32).toString("hex");
  const bodyRaw = JSON.stringify(event);
  let ready;
  let httpStatus;
  await source.run.call({
    signingSecret,
    http: { respond: ({ status }) => { httpStatus = status; } },
    $emit: (payload) => { ready = payload; },
  }, {
    method: "POST", bodyRaw,
    headers: { "x-meetstream-signature": "sha256=" + createHmac("sha256", signingSecret).update(bodyRaw).digest("hex") },
  });
  if (!ready || httpStatus !== 204) throw new Error("The signed fixture did not trigger the workflow.");
  const meetstreamAi = {
    async getTranscriptions() {
      return { transcriptions: [{provider: "meetstream", transcript_id: event.transcript_id}] };
    },
    async getTranscript() {
      return { status: 200, data: [
        { participant: { name: "Nora" }, words: [{ text: "We agreed to ship the cobalt notebook on Tuesday." }] },
        { speaker: "Eli", transcript: "I will send the final cover proof on Monday." },
      ] };
    },
  };
  const result = await action.run.call({ meetstreamAi, botId: ready.bot_id, transcriptId: ready.transcript_id }, { $: { export() {} } });
  const store = new Map();
  const { key } = await delivery.run.call({ store, result, eventId: ready.event_id });
  return { key, ...store.get(key) };
}
