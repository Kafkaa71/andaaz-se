# Deployment

## Local development

Use [native PowerShell](SETUP.md) for normal development. An optional Compose configuration builds a snapshot of the same three services. It binds host ports to loopback, excludes local environment files and provides no AWS credentials or MongoDB container. Docker Desktop must be running in Linux container mode. Stop the native services first.

```powershell
docker compose config --quiet
docker compose up --build
```

In another terminal use `npm.cmd run smoke` with the default ports. Run `docker compose down` to stop the local stack. Rebuild after source changes. To change host bindings, copy the root `.env.example` to `.env` and edit the port numbers. The containers continue to use their internal ports. The development image runs Vite and is unsuitable for public hosting.

Use the Compose setup only for local preview. The native stack supports the development AWS profile.

## Implemented production path

See [the production guide](../infrastructure/production/README.md). The current stack co-locates the API and loopback worker in an ECS task. It uses MongoDB leases for coordination and serves the built frontend from Express. The diagram below describes an alternative future split with SQS and Amplify.

## Alternative architecture

Keep regional infrastructure and inference in Asia Pacific (Sydney), `ap-southeast-2`. Use the existing private project bucket. The current launcher runs locally and uses the existing AWS profile. Do not deploy its development token scheme.

```mermaid
flowchart LR
  Browser -->|Static site| Amplify
  Browser -->|Authenticated HTTPS| ALB[Load balancer]
  ALB --> API[Express on ECS Fargate]
  Browser -->|Presigned POST| S3[(Private S3)]
  API -->|Check uploads| S3
  API --> Atlas[(MongoDB Atlas)]
  API --> Q[SQS jobs]
  Q --> Worker[Python on ECS Fargate]
  Q --> DLQ[Dead letter queue]
  Worker --> S3
  Worker --> Transcribe
  Transcribe --> S3
  Worker --> Bedrock
  Worker -->|Authenticated result| API
  ECR --> API
  ECR --> Worker
  API --> CW[CloudWatch]
  Worker --> CW
  Device[Optional ESP32] -.-> IoT[IoT Core]
  IoT -.-> Lambda[Optional ingestion Lambda]
  Lambda -.-> API
```

No infrastructure has been deployed. Review [AWS setup](AWS_SETUP.md) before any billable work. The initial cloud test requires only S3 and Transcribe plus identity and budget configuration.

For production, serve the built frontend, isolate worker networking, use separate least-privilege task roles, and store application secrets outside images. Scale workers by queue age with a concurrency ceiling and a dead letter queue. Track time per stage, retries, failure rates, queue age, inference usage and cost. Exclude user media, transcript text, cookies, object URLs, signed requests and credentials from logs. Review load balancer, network transfer, container runtime and logging costs before enabling persistent services.
