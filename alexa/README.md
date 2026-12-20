# Alexa kitchen guide

Try **Family favourites** in the running app, open a sample, expand **Alexa preview** and select **Start over**. Use **Next**, **Previous**, **Repeat** or **Ingredients**. Read aloud requests a locally installed browser voice. This preview uses the same navigation code as Lambda. It does not record audio.

The linked skill uses the family's most recently updated completed recipe with steps. It retains only the job ID and step index in session attributes. Every request for content rechecks the linked account. Alexa receives recipe text for speech. Do not link an account without consent from everyone sharing that cookbook.

## Connect a private development skill

1. Create a custom skill in the Alexa developer console in English (India). Import [en-IN.json](en-IN.json) in the interaction model JSON editor. Build it and copy the skill ID. Collect its exact account-linking redirect URLs for the Sydney stack's AlexaRedirects parameter.
2. Deploy the [Sydney application](../infrastructure/production/README.md). Run `npm run infra:build` from the repository root. Deploy the generated voice template through CloudFormation in the Alexa endpoint region selected for your skill. Use the skill ID as SkillId and the HTTPS site origin without a trailing slash as ApiOrigin. The function receives permission for that skill ID alone. Review the region and data handling before deploying outside Sydney.
3. In the skill endpoint settings, select Lambda and paste the Endpoint output. Enable account linking with authorization code grant. Use the Login output followed by `/oauth2/authorize` and `/oauth2/token` respectively. Set the scope to `openid`. Use the AlexaClient output and its client secret from Cognito directly in the console. Use HTTP Basic client authentication. Never add the secret to this repository or the browser.
4. Link a family member's account and save a recipe with steps. In the Alexa simulator say “Open Andaaz Kitchen”, “ingredients”, “next”, “repeat”, “previous”, “start over” and “stop”. A missing or expired link returns a LinkAccount card. The skill makes no transcription or model calls.
