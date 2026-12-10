# Automated Meeting Recaps with Pipedream and MeetStream

Send a bot to a meeting, post in its chat and save a speaker-attributed recap when the transcript is ready. The package contains nine actions and one instant source for the existing Pipedream app `meetstream_ai`.

Meeting hosts can start with the [recap quickstart](quickstart.md).

## Development

Use Node.js 20 or newer. Run `npm ci`, then `npm test` for the webhook and action suites.

## Connect a private Pipedream workspace

1. In MeetStream, open **Configure → API Keys** and create a key for the account that will own the bots. Keep the raw key in a secret store. [MeetStream setup](https://docs.meetstream.ai/guides/get-started/dashboard-setup)
2. In Pipedream, choose **Accounts → Connect an app → MeetStream AI** and enter the raw key. The components add the `Authorization: Token` prefix when calling `https://api.meetstream.ai/api/v1`. [API reference](https://docs.meetstream.ai/api-reference/introduction)
3. Install the Pipedream CLI, run `pd login -p meetstream-test`, select the intended workspace, and check `pd whoami -p meetstream-test`. From this project directory, publish the actions to that workspace and deploy the trigger. The source prompts for its webhook secrets. [Pipedream CLI](https://pipedream.com/docs/cli/reference)

```sh
for component in components/meetstream_ai/actions/*/*.mjs examples/save-summary.mjs; do
  pd publish "$component" -p meetstream-test || break
done

pd deploy --prompt-all components/meetstream_ai/sources/transcript-ready/transcript-ready.mjs meetstream-transcript-ready -p meetstream-test
```

### Choose the webhook scope

- **Single bot.** Generate a 32-byte secret with `openssl rand -hex 32`. Enter it as **Per-bot Callback Token** and leave **Workspace Webhook Signing Secret** empty. Copy the deployed source URL, append a slash and the token, then enter that full URL in **Create Bot → Per-bot Callback URL**. Treat the full URL as a secret. The source validates the path and accepts only the transcript-ready event.
- **Workspace.** Deploy the source with both secret fields empty to allocate its URL. In MeetStream **Configure → Webhooks**, register that URL for `transcription.processed`, copy the signing secret, and set it on the existing Pipedream source in **Configuration**. Until configured, the source responds with HTTP 503. It verifies HMAC-SHA256 over the original JSON bytes. A signed workspace endpoint takes precedence when both fields are set. [MeetStream webhook setup](https://docs.meetstream.ai/guides/webhooks/workspace-webhooks) · [Signature format](https://docs.meetstream.ai/guides/webhooks/webhook-signature-verification)

### Build the transcript-to-recap workflow

1. Create a private Pipedream data store. Create a workflow, choose the deployed **New Ready Transcript (Instant)** source as its trigger and add **Get Meeting Summary**.
2. Connect the MeetStream account. Set **Bot ID** to `{{steps.trigger.event.bot_id}}`. If the event contains a transcript ID, use `{{steps.trigger.event.transcript_id}}` for **Transcript ID**. A normal post-call event can omit that field. With only a bot ID, the summary action lists post-call runs. It reads the single matching transcript by ID, or asks for an explicit ID if there are multiple runs. For re-transcription, pass the ID returned by the request that started the intended run. An ID from a different bot is rejected.
3. Name the summary step `get_meeting_summary`. Add **Save Meeting Summary to Data Store**. Select your private store, map **Meeting Summary** to `{{steps.get_meeting_summary.$return_value}}`, and map **Event ID** to `{{steps.trigger.event.event_id}}`.
4. Deploy. Run **Create Bot** with a private meeting URL, select **Post-call Transcription Provider → meetstream**, and explicitly select **Audio Required → true** and **Video Required → false**. For a per-bot callback, supply the tokenized URL. Use one stable idempotency key for retries of that logical creation.
5. Admit the bot, speak a test decision and end the meeting or run **Remove Bot**. The ready event triggers retrieval, excerpt selection and storage. Look up the entry using the final step’s returned `key`. Re-delivery of the same event overwrites the same record. [Post-call transcription](https://docs.meetstream.ai/guides/transcription-recordings/post-call-transcription)

## Actions

| Action | Request or behavior |
| --- | --- |
| Create Bot | `POST /bots/create_bot`. Supports post-call transcription, live streaming, callback URLs, MIA configuration and keyed retries. |
| Get Bot Status | `GET /bots/{id}/status` |
| Get Recorded Audio | `GET /bots/{id}/get_audio` |
| Get Transcription | `GET /bots/{id}/get_transcript` or `GET /transcript/{transcript_id}/get_transcript` |
| Remove Bot | `POST /bots/{id}/remove_bot`. Requests a graceful exit. Recording retention follows the account policy. |
| Create MIA Agent | `POST /mia`. Returns a reusable `agent_config_id`; put it in Create Bot to run that agent in a meeting. |
| Get Meeting Summary | Fetches the formatted transcript and selects up to 20 speaker-attributed excerpts locally. Returns `method`, `summary`, `highlights`, `bot_id` and `transcript_id`. |
| Get Meeting Participants | `GET /bots/{id}/get_participants`. Run after the meeting for a complete list. |
| Send In-Meeting Chat Message | `POST /bots/{id}/send_message` with a trimmed `message` between 1 and 2,000 characters. The response acknowledges submission. |

**Why the recap uses transcript excerpts.** MeetStream's published spec exposes transcripts and bot details. Its SDK changelog confirms the earlier `/bots/{id}/summary` route returns 404. The summary action selects representative sentences by word frequency, keeps speaker attribution and returns excerpts in transcript order. It works without an LLM credential. Selection quality depends on the transcript and sentence boundaries. [Official SDK changelog](https://github.com/meetstream-ai/meetstream-node/blob/main/CHANGELOG.md#144-2026-11-23) · [OpenAPI spec](https://docs.meetstream.ai/openapi.json)

**Example MIA pipeline configuration.** Enter a descriptive agent name, select `pipeline`, and enter these three JSON objects in their respective fields. The provider-owned keys are selected per section. Creating a configuration and dispatching a bot are separate actions. [MIA guide](https://docs.meetstream.ai/guides/mia/mia-api-guide)

```json
{
  "model": {"provider":"openai","model":"gpt-4.1-mini","system_prompt":"Answer questions about this meeting briefly.","key_source":"meetstream"},
  "voice": {"provider":"openai","voice_id":"alloy","key_source":"meetstream"},
  "transcriber": {"provider":"deepgram","model":"nova-3","key_source":"meetstream"}
}
```

## Existing workflow upgrades and errors

The five existing action keys, connected-account field and original input names are preserved. Update the action version in each workflow to pick up the production hostname. Live transcription now requires a streaming provider together with its webhook. Existing workflows with **Deepgram API Key** set select Deepgram streaming. Save the actual provider credential in **MeetStream → Integrations → Transcription**. New workflows can select Deepgram explicitly. Only the live webhook URL goes into `live_transcription_required`. [Live transcription guide](https://docs.meetstream.ai/guides/transcription-recordings/live-transcription)

| Response | Handling |
| --- | --- |
| 202 | Existing audio and transcription actions preserve the processing response body and label the step according to the reported state. For a pending transcript, wait for `transcription.processed` before retrying. When MeetStream returns `Current status: Skipped`, the summary action reports that no audio was recorded. That run has no recap. |
| 400 / 401 / 403 | Check fields, provider settings and the connected account. Bot IDs and keys must belong to the same MeetStream account. |
| 404 / 409 | Check the ID and meeting state. Participant data can appear after the bot exits. Chat needs a bot in the meeting. A missing transcript may mean no post-call provider was configured. |
| 422 | Check the failed transcription run and its provider configuration before requesting a new run. |
| 429 / 5xx | Retry reads with backoff. Respect `Retry-After` when provided. Check meeting chat before resending after an ambiguous network failure. |
| 507 on Create Bot | A replay with the same idempotency key returns the original bot. An unkeyed 507 fails. |

The source acknowledges unrelated events, checks the signed body or callback token, and deduplicates by bot and transcript ID when the run is identified. Otherwise it uses the provider event ID, with a digest of the original body for legacy deliveries. A dashboard resend that omits both IDs returns HTTP 422. Replay that run by supplying its transcript ID to **Get Meeting Summary**. Its three-hour freshness window covers MeetStream’s documented automatic retry schedule. For a later manual replay, run the recap by transcript ID. [Webhook event and retry reference](https://docs.meetstream.ai/guides/webhooks/webhooks-and-events)

## License

This project modifies the upstream Pipedream MeetStream client and its five original actions. This software is made available by Pipedream, Inc., under the terms of the Pipedream Source Available License, Version 1.0 located at https://github.com/PipedreamHQ/pipedream/blob/master/LICENSE. By installing, downloading, accessing, using or distributing the Software, you agree to the terms of such License Agreement. See [LICENSE](LICENSE).
