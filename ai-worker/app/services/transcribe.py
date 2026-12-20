import json
from secrets import token_hex
from contextlib import closing

from botocore.config import Config

from app.schemas.transcription import Job, JobResult, Transcript, Word


def missing_probe_job(error) -> bool:
    detail = error.response["Error"]
    return (detail["Code"] == "BadRequestException" and
            "requested job couldn't be found" in detail.get("Message", "").lower())


def parse_transcript(document: dict, expected_name: str) -> Transcript:
    if document.get("jobName") != expected_name or document.get("status") != "COMPLETED":
        raise ValueError("Unexpected transcript")
    results = document["results"]
    text = results["transcripts"][0]["transcript"]
    words = []
    for item in results["items"]:
        # Punctuation is preserved in the full text and has no speech timestamp.
        if item["type"] == "punctuation":
            continue
        if item["type"] != "pronunciation":
            raise ValueError("Unknown transcript item")
        choice = item["alternatives"][0]
        words.append(Word(text=choice["content"], start=item["start_time"],
                          end=item["end_time"], confidence=choice.get("confidence")))
    if text.strip() and not words:
        raise ValueError("Missing word times")
    return Transcript(text=text, words=sorted(words, key=lambda word: word.start))


class TranscriptionService:
    def __init__(self, transcribe, s3):
        self.transcribe = transcribe
        self.s3 = s3

    @classmethod
    def from_settings(cls, settings):
        session = settings.aws_session()
        config = Config(connect_timeout=3, read_timeout=8,
                        retries={"mode": "standard", "total_max_attempts": 2})
        return cls(session.client("transcribe", config=config), session.client("s3", config=config))

    def check_access(self):
        # A random missing name checks read access without starting a paid job.
        try:
            self.transcribe.get_transcription_job(
                TranscriptionJobName="andaaz-probe-" + token_hex(16))
        except self.transcribe.exceptions.BadRequestException as error:
            if not missing_probe_job(error):
                raise

    def start(self, job: Job) -> JobResult:
        # Standard batch submission. The caller has direct access to the two prefixes.
        try:
            result = self.transcribe.start_transcription_job(
                TranscriptionJobName=job.name,
                LanguageCode=job.language,
                MediaFormat="mp4",
                Media={"MediaFileUri": job.media_uri},
                OutputBucketName=job.bucket,
                OutputKey=job.result_key,
            )
        except self.transcribe.exceptions.ConflictException:
            # A lost response can leave a real job running. Reconcile the same name.
            return self.poll(job)
        return self._result(job, result["TranscriptionJob"])

    def poll(self, job: Job) -> JobResult:
        result = self.transcribe.get_transcription_job(TranscriptionJobName=job.name)
        return self._result(job, result["TranscriptionJob"])

    def _result(self, job: Job, record: dict) -> JobResult:
        if (record["TranscriptionJobName"] != job.name
                or record["Media"]["MediaFileUri"] != job.media_uri
                or record["LanguageCode"] != job.language):
            raise ValueError("Job metadata mismatch")
        status = record["TranscriptionJobStatus"]
        if status != "COMPLETED":
            return JobResult(status=status)
        # Never fetch a URL supplied by the transcript or browser.
        response = self.s3.get_object(Bucket=job.bucket, Key=job.result_key)
        with closing(response["Body"]) as body:
            if response["ContentLength"] > 8 * 1024 * 1024:
                raise ValueError("Oversized transcript")
            transcript = parse_transcript(json.loads(body.read()), job.name)
        return JobResult(status=status, transcript=transcript)

    def delete(self, job: Job) -> JobResult:
        # Remove the stored transcript even if permission to delete job metadata is missing.
        self.s3.delete_object(Bucket=job.bucket, Key=job.result_key)
        try:
            self.transcribe.delete_transcription_job(TranscriptionJobName=job.name)
        except self.transcribe.exceptions.BadRequestException as error:
            # AWS reports a missing job as a BadRequest on repeated cleanup.
            message = error.response["Error"]["Message"].lower()
            if not any(part in message for part in ("couldn't be found", "not found",
                                                     "doesn't exist", "does not exist")):
                raise
        return JobResult(status="DELETED")
