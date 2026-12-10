import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import app from "../components/meetstream_ai/meetstream_ai.app.mjs";
import source from "../components/meetstream_ai/sources/transcript-ready/transcript-ready.mjs";
import { summarize } from "../components/meetstream_ai/common/summary.mjs";
import { runRecapFixture } from "./recap-fixture.mjs";
import delivery from "../examples/save-summary.mjs";

const actions = {};
for (const name of ["create-bot", "get-audio", "get-bot-status", "get-transcription", "remove-bot", "create-mia-agent", "get-participants", "send-chat-message", "get-meeting-summary"]) {
  actions[name] = (await import(`../components/meetstream_ai/actions/${name}/${name}.mjs`)).default;
}
const dummy = "fixture-access-secret";
const $ = { export() {} };
let server, client, request, reply;
before(async () => {
  server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    request = { method: req.method, path: req.url, headers: req.headers, body: chunks.length ? JSON.parse(Buffer.concat(chunks)) : null };
    if (req.url === "/api/v1/bots/test-bot/transcriptions") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({transcriptions: [{provider: "meetstream", transcript_id: "run-two"}]}));
      return;
    }
    const { status = 200, data = {}, headers = {} } = reply;
    res.writeHead(status, { "Content-Type": "application/json", ...headers });
    res.end(JSON.stringify(data));
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  client = { ...app.methods, $auth: { api_key: dummy }, _baseUrl: () => `http://127.0.0.1:${server.address().port}/api/v1` };
});
after(() => new Promise(resolve => server.close(resolve)));
function run(name, props = {}) { return actions[name].run.call({ meetstreamAi: client, botId: "test-bot", ...props }, { $ }); }

test("all five original action keys, production host and token scheme", async () => {
  assert.equal(app.methods._baseUrl(), "https://api.meetstream.ai/api/v1");
  for (const [name, method, url] of [
    ["create-bot", "POST", "/bots/create_bot"], ["get-bot-status", "GET", "/bots/test-bot/status"],
    ["get-audio", "GET", "/bots/test-bot/get_audio"], ["get-transcription", "GET", "/bots/test-bot/get_transcript"],
    ["remove-bot", "POST", "/bots/test-bot/remove_bot"],
  ]) {
    reply = { data: { bot_id:"test-bot", status:"Active" } };
    assert.equal(actions[name].key, "meetstream_ai-" + name);
    assert.deepEqual(await run(name, { meetingLink: "https://meet.google.com/example" }), reply.data);
    assert.equal(request.path, "/api/v1" + url);
    assert.equal(request.method, method);
    assert.equal(request.headers.authorization, "Token " + dummy);
  }
});

test("create bot sends only selected options and handles keyed 507 replay", async () => {
  reply = { status: 201, data: {bot_id:"bot"} };
  await run("create-bot", { meetingLink: "https://meet.google.com/example", videoRequired: false });
  assert.deepEqual(request.body, { meeting_link: "https://meet.google.com/example", video_required: false });
  reply.status = 507;
  const out = await run("create-bot", { meetingLink: "example", idempotencyKey: "one-create", agentConfigId: "agent",
    deepgramApiKey: "legacy-test-key", liveTranscriptionRequired: "https://example.invalid/live", postCallProvider: "meetstream",
    callbackUrl: "https://example.invalid/callback", liveAudioRequired: "wss://example.invalid/audio" });
  assert.equal(out.bot_id, "bot");
  assert.equal(request.headers["idempotency-key"], "one-create");
  assert.deepEqual(request.body.recording_config.transcript.provider, { meetstream: {}, deepgram_streaming: {model:"nova-3"} });
  assert.equal(request.body.callback_url, "https://example.invalid/callback");
  assert.equal(request.body.agent_config_id, "agent");
  assert.ok(!JSON.stringify(request).includes("legacy-test-key"));
  await assert.rejects(run("create-bot"), { status: 507 });
});

test("MIA, participants, live chat and explicit transcript ID use documented routes and shapes", async () => {
  reply = {status:201,data:{agent_config_id:"agent"}};
  const fields = { agentName:"Recap", mode:"pipeline", model:{provider:"openai",model:"gpt-4.1-mini",system_prompt:"Help."}, voice:{provider:"openai",voice_id:"alloy"}, transcriber:{provider:"deepgram"} };
  assert.equal((await run("create-mia-agent", fields)).agent_config_id, "agent");
  assert.equal(request.path,"/api/v1/mia");
  assert.deepEqual(request.body.model, fields.model);
  await assert.rejects(run("create-mia-agent", {mode:"pipeline"}), /both Voice and Transcriber/);
  reply = {data:[{displayName:"Eli"}]};
  assert.deepEqual(await run("get-participants"), reply.data);
  assert.equal(request.path,"/api/v1/bots/test-bot/get_participants");
  reply = {data:{status:"accepted"}};
  await run("send-chat-message",{message:"  Ready?  "});
  assert.equal(request.method,"POST");
  assert.equal(request.path,"/api/v1/bots/test-bot/send_message");
  assert.deepEqual(request.body,{message:"Ready?"});
  await assert.rejects(run("send-chat-message",{message:" "}),/2000/);
  await assert.rejects(run("send-chat-message",{message:"a".repeat(2001)}),/2000/);
  reply = {data:[{speaker:"Eli",transcript:"Ready."}]};
  const result = await run("get-meeting-summary",{transcriptId:"run-two"});
  assert.equal(request.path,"/api/v1/transcript/run-two/get_transcript");
  assert.equal(result.summary,"Eli: Ready.");
  assert.equal(result.method,"extractive");
  assert.equal((await run("get-transcription",{transcriptId:"run-two"}))[0].speaker,"Eli");
  await assert.rejects(run("get-bot-status",{botId:".."}), /valid MeetStream resource/);
});

test("errors and full-response reads never expose authentication, request bodies or request objects", async (t) => {
  const log = t.mock.method(console, "log", () => {});
  const exportSpy = t.mock.method($, "export", () => {});
  for (const status of [400,401,403,404,409,422,429,500,503]) {
    reply={ status, headers:{"retry-after":"10"}, data:{message:"Upstream echoed " + dummy,config:{headers:{Authorization:"Token " + dummy}}} };
    await assert.rejects(run("get-transcription"), (error) => {
      assert.equal(error.status, status);
      assert.match(error.message, /Retry after 10 seconds/);
      assert.ok(!error.message.includes(dummy));
      assert.ok(!error.config && !error.request && !error.response);
      return true;
    });
  }
  reply={data:{status:"success"}};
  const full = await client.getBotStatus({botId:"test",returnFullResponse:true});
  assert.ok(!full.config && !full.request);
  assert.equal(log.mock.callCount(),0);
  assert.equal(exportSpy.mock.callCount(),0);
  await assert.rejects(app.methods._makeRequest.call({...client, _baseUrl: () => "http://127.0.0.1:1"}, {path:"/test"}), error => !error.config && !error.request && /MeetStream request failed/.test(error.message));
});

test("existing reads preserve 202 bodies and summary never delivers pending or empty transcripts", async () => {
  reply={status:202,data:{message:"Still processing"}};
  assert.deepEqual(await run("get-transcription"), reply.data);
  assert.deepEqual(await run("get-audio"), reply.data);
  await assert.rejects(run("get-meeting-summary"), /HTTP 202/);
  reply={data:[]};
  await assert.rejects(run("get-meeting-summary"),/no spoken text/);
});

test("terminal skipped and no_audio states do not recommend an impossible retry", async () => {
  const exported = [];
  const options = { $: { export(name, value) { exported.push(value); } } };
  const props = { meetstreamAi: client, botId: "test-bot" };
  for (const data of [{message:"Transcript is still being processed. Current status: Skipped."}, {transcript_status:"Skipped"}]) {
    reply = {status:202, data};
    await assert.rejects(run("get-meeting-summary"), /skipped transcription because no audio/);
    assert.deepEqual(await actions["get-transcription"].run.call(props, options), data);
    assert.match(exported.at(-1), /skipped transcription/);
  }
  reply = {data:{audio_status:"no_audio"}};
  assert.deepEqual(await actions["get-audio"].run.call(props, options), reply.data);
  assert.match(exported.at(-1), /No audio was recorded/);
});

test("summaries retain speakers supplied by current and legacy formats", () => {
  const rows=[{participant:{name:"Ana"},words:[{text:"Cobalt notebook."}]},{speaker:"Kai",transcript:"Ship on Tuesday."}];
  assert.equal(summarize(rows).summary,"Ana: Cobalt notebook.\nKai: Ship on Tuesday.");
  assert.equal(summarize([...rows,...rows],1).highlights.length,1);
  assert.throws(()=>summarize(rows,21),/Maximum Highlights/);
});

test("source authenticates exact bytes, filters events, and emits stable replay IDs", async () => {
  const key="webhook-secret", token="a".repeat(64);
  const evt={bot_event:"transcription.processed",bot_id:"bot",event_id:"evt",timestamp:new Date().toISOString()};
  async function receive({payload=evt,raw=JSON.stringify(payload),signature,method="POST",signed=true,path="/",tokenProp,signingKey=key}={}) {
    const records=[]; let status;
    const headers={"x-meetstream-signature":signature??("sha256="+createHmac("sha256",key).update(raw).digest("hex"))};
    await source.run.call({signingSecret:signed?signingKey:undefined,callbackToken:tokenProp,http:{respond:(r)=>{status=r.status;}},$emit:(event,meta)=>records.push({event,meta})},{bodyRaw:raw,method,path,headers});
    return {status,records};
  }
  assert.equal((await receive()).records[0].meta.id,"evt");
  assert.equal((await receive()).records[0].meta.id,(await receive()).records[0].meta.id);
  assert.equal((await receive({signature:"sha256=abcd"})).status,401);
  assert.equal((await receive({raw:JSON.stringify(evt,null,2),signature:"sha256="+createHmac("sha256",key).update(JSON.stringify(evt)).digest("hex")})).status,401);
  assert.equal((await receive({raw:"{"})).status,400);
  assert.equal((await receive({method:"GET"})).status,405);
  assert.equal((await receive({payload:{...evt,bot_event:"transcription.failed"}})).records.length,0);
  assert.equal((await receive({payload:{...evt,timestamp:"2000-01-01T00:00:00Z"}})).status,401);
  assert.equal((await receive({payload:{...evt,timestamp:new Date(Date.now()-2*3600000).toISOString()}})).status,204);
  assert.equal((await receive({signed:false})).status,503);
  assert.equal((await receive({signed:false,tokenProp:token})).status,401);
  assert.equal((await receive({signed:false,tokenProp:token,path:"/"+token})).records.length,1);
});

test("transcript-ready fixture reaches private storage, and a replay overwrites the same entry", async () => {
  const result=await runRecapFixture(); assert.match(result.summary,/Tuesday/);
  const store=new Map();
  for(let i=0;i<2;i++) await delivery.run.call({store,result,eventId:"evt"});
  assert.equal(store.size,1); assert.equal([...store.values()][0].summary,result.summary);
});
