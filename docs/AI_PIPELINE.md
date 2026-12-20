# Andaaz Engine plan

Phase 2 implements standard Transcribe batch submission, polling, Hindi and Indian English selection, validation and word timestamps. The worker uses the existing profile in Sydney, reads output from `results/` and preserves punctuation in the full text. A synthetic Sydney batch job completed successfully with word-level timing. The landing page walkthrough remains a written example.

The worker calls Sydney Nova Lite only on explicit recipe or visual requests. A recipe request uses numbered transcript words. A visual request downloads the clip to temporary storage, samples up to eight frames with OpenCV's FFmpeg backend, and sends resized JPEGs to Nova Lite. Within each interval the sampler compares three candidate thumbnails. The worker verifies frame indices, attaches nearby words within five seconds and keeps model estimates separate from family confirmations. Single frames cannot establish total amounts, repeated movements or calibrated measurements. Unobserved actions may be missing.

The following sections describe longer-term designs, including agent orchestration and calibrated sensing.

## First working slice

1. Validate media before starting a paid job. For the first test, select Hindi or Indian English explicitly. Cache the word-level Transcribe response by family, verified content hash, language and processing version.
2. Preserve each original token and time. Normalise a separate copy for matching Hindi and Romanised expressions like `थोड़ा सा`, `thoda sa`, `itna`, `aisa`, `ek mutthi` and `ek chutki`. Speech alone is insufficient for estimating a visible quantity.
3. Read presentation timestamps with FFmpeg and sample with OpenCV. Use inexpensive scene and motion changes to prioritise frames. Add configurable limits on duration, frames per event, total calls and retries.
4. Retrieve nearby events from a sorted timestamp index. Keep speech and action intervals separate. Preserve unmatched actions, unmatched speech and alternatives if multiple actions overlap.
5. Validate structured results with Pydantic before persistence. Represent missing values as null. Store source frame keys with the action time. Ask for confirmation when evidence conflicts or a quantity remains uncertain.

## Gesture interpretation

```mermaid
flowchart TD
  Speech[Words with timestamps] --> Window[Find events within five seconds on either side]
  Frames[Frames, motion and scene changes] --> Window
  Hands[Optional hand landmarks] -.-> Window
  Sensor[Optional calibrated readings] -.-> Window
  Window --> Compare[Compare before, action and after with spoken context]
  Compare --> Enough{Sufficient evidence?}
  Enough -->|Yes| Link[Preserve separate times, frames and confidence]
  Enough -->|No| Budget{Expansion budget left?}
  Budget -->|Yes| Expand[Widen bounded window] --> Compare
  Budget -->|No| Ask[Keep uncertain event and request clarification]
  Frames --> Silent[Retain actions without speech]
```

For example, `thoda sa ghee` at 12 seconds and two spoonfuls at 15 seconds can support an unverified visual count. There is no gram or millilitre value until speech, a confirmed utensil, a calibrated reference or a sensor supports one. A camera may show browning or texture. Smell and taste require attributed speech.

## Agent orchestration

```mermaid
flowchart LR
  Sources[Transcript, selected frames and metadata] --> A[Strands multimodal analysis agent]
  A --> Match[Deterministic temporal alignment]
  Match --> B[Strands recipe generation agent]
  B --> C[Strands validation agent]
  C --> Rules[Pydantic and evidence checks]
  Rules -->|Valid| API[Authorised recipe persistence]
  Rules -->|Uncertain| Questions[Clarification questions]
  Rules -->|Invalid| Fail[Bounded repair or safe failure]
```

Treat all transcript text and pixels as untrusted data. Agents receive only relevant evidence and narrowly scoped read tools. Keep authorisation, time indexing, sensor calculations, usage limits and final writes in deterministic code. Require evidence for exact quantities even if the model output passes schema validation. Avoid tool loops and model calls for simple calculations. See [model profile and privacy constraints](AWS_SETUP.md).
