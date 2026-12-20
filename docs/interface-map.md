# Andaaz Se feature inventory

| Destination | Existing functionality | Implementation |
| --- | --- | --- |
| Home | Discovery, stories, follows, comments, reactions, shares, creator attribution | Landing, ui, Account, state, routes/community, Community model |
| Search and Explore | Region, ingredients, season, challenge, map, creators | Discover, MapChoice, recommend |
| Family Upload | Private recording preview, upload, transcription, captions, motion pairs, Hindi translation, clarification, scale, review | Studio, VideoPreview, Transcription, RecipeJournal, Engine, services/jobs, ProcessingJob, worker routes and vision |
| Write by hand | Notes, consent, family sharing, remix, recreation | Studio Create and community post |
| Recipes | Collections, saved, owned and shared recipes, book reader | Discover Book and state |
| Recipe | Portions, timeline, discussion, lineage, attribution, original media | Recipes Detail, Media, Ingredients |
| Cooking | Read aloud, timer, camera, comparison and scale | Recipes Cook, Together, VoiceGuide, KitchenTimer |
| Visual steps | Authenticated playback, optional illustrations and skill requests | Visual, stories, worker illustrate, Alexa Lambda |
| Account | Family membership, settings, profile, notifications, messages | Shell, Account, Discover Family, accounts, community |
| More | Reels, recordings, kitchen, spice box, walkthrough | Pages, WorldPage, Landing, Recipes |
| Deployment | Sydney private S3, Transcribe, Nova Lite, MongoDB, skill and service configuration | infrastructure, backend config, worker config, alexa |

Family access is enforced by server queries. Browser samples are local. Image generation requires private worker STORY_IMAGE_KEY or the production StoryImageSecretArn and explicit consent. Verify provider access before use. Alexa requires deployed Lambda, interaction model and account linking.
