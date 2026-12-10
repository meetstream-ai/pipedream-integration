# Get a meeting recap with Pipedream and MeetStream

After a meeting finishes, this workflow saves short transcript excerpts with the speakers’ names in a private Pipedream data store.

**Before your first meeting**, ask your workspace administrator to connect MeetStream, deploy the recap workflow, and give you access to the workflow and its private store. Ask which bot-creation step to use for your meeting. Administrators can follow the [technical setup guide](README.md).

1. **Start the bot.** In the configured **Create Bot** step, enter the meeting link you host. Choose **meetstream** for post-call transcription, enable audio, and run the step once. If your workspace uses a per-meeting callback, the administrator should configure it for this bot.
2. **Admit it to the meeting.** Let attendees know the meeting is being transcribed. Discuss the decision as usual. When you finish, end the meeting or have the operator remove the bot.
3. **Find the recap.** Open the recap workflow’s run history after transcription finishes. Open the successful run for your meeting, then its **Save Meeting Summary to Data Store** step. Copy the returned key and open that entry in the private store. The summary and highlights show the selected passages and who said them.

If no run appears, ask your administrator whether the bot joined and the transcript-ready notification arrived. If transcription is pending, check again later. A skipped transcript has no recap. Give the administrator the bot ID so they can find the right run.
