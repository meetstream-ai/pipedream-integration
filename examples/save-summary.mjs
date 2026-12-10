// Publish to your private workspace and add after Get Meeting Summary.
export default {
  key: "meetstream-private-save-summary",
  name: "Save Meeting Summary to Data Store",
  description: "Save an extractive meeting summary in a Pipedream Data Store with a stable key.",
  type: "action",
  version: "0.0.1",
  props: {
    store: { type: "data_store", label: "Private Summary Store" },
    result: { type: "object", label: "Meeting Summary" },
    eventId: { type: "string", label: "Event ID", optional: true },
  },
  async run() {
    const { bot_id, transcript_id, method, summary, highlights } = this.result;
    if (!bot_id || !summary) throw new Error("Map Meeting Summary to the summary action's return value.");
    const key = `meetstream:${bot_id}:${transcript_id || this.eventId || "first"}`;
    await this.store.set(key, { bot_id, transcript_id, method, summary, highlights });
    return { key };
  },
};
