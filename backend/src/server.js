import { createApp } from './app.js'
import { readConfig } from './config/env.js'
import { createCommunityStore } from './services/communityStore.js'
import { createDynamoClient } from './services/dynamo.js'
import { jobService } from './services/jobs.js'
import { recipesService } from './services/recipes.js'
import { uploadService } from './services/uploads.js'
import { workerClient } from './services/worker.js'

const config = readConfig()
let jobs
let stopRunner
if (config.mode === 'aws') {
  const docClient = createDynamoClient(config)
  const communityStore = createCommunityStore(config, docClient)
  const createJobs = (scoped) =>
    jobService(scoped, uploadService(scoped), workerClient(scoped), recipesService(scoped), {
      docClient,
      communityStore,
    })
  if (config.production) {
    const families = new Map()
    config.forFamily = (family) => {
      if (!families.has(family)) {
        if (families.size >= 128) families.delete(families.keys().next().value)
        families.set(family, createJobs({ ...config, family }))
      }
      return families.get(family)
    }
  }
  jobs = createJobs(config)
}
const app = createApp(config, jobs)
const server = app.listen(config.port, config.host, (error) => {
  if (error) {
    console.error(`Cannot start API on port ${config.port} (${error.code})`)
    process.exitCode = 1
    return
  }
  stopRunner = jobs?.run()
  console.log(`Andaaz Se API · ${config.mode} · http://${config.host}:${config.port}`)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    stopRunner?.()
    server.close()
  })
}
