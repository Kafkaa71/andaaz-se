"""Explicit Sydney checks. No account IDs, object data or credentials in output."""
import argparse
import sys
from urllib.error import URLError
from urllib.request import Request, urlopen
from secrets import token_hex

from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from app.config import Settings
from app.services.transcribe import missing_probe_job


def describe(error):
    if not isinstance(error, ClientError):
        return type(error).__name__
    info = error.response["Error"]
    message = info.get("Message", "").lower()
    reason = " (service control policy)" if "service control policy" in message else ""
    return info["Code"] + reason


def probe(label, operation):
    try:
        result = operation()
        print(f"{label} - {result}")
        return result
    except (BotoCoreError, ClientError) as error:
        print(f"{label} - {describe(error)}")
        return None


def check_object(s3, bucket, prefix):
    key = f"{prefix}/andaaz-check-{token_hex(16)}.txt"
    payload = b"Andaaz Se temporary access check"
    target = {"Bucket": bucket, "Key": key}
    try:
        saved = s3.put_object(**target, Body=payload, IfNoneMatch="*", ChecksumAlgorithm="SHA256")
    except (BotoCoreError, ClientError) as error:
        print(f"{prefix}/ PutObject - {describe(error)}")
        return False

    try:
        head = s3.head_object(**target, ChecksumMode="ENABLED")
        response = s3.get_object(**target, IfMatch=head["ETag"])
        with response["Body"] as body:
            matched = body.read() == payload and head["ChecksumSHA256"] == saved["ChecksumSHA256"]
        print(f"{prefix}/ PutObject, HeadObject, GetObject - verified={matched}")
    except (BotoCoreError, ClientError) as error:
        print(f"{prefix}/ HeadObject or GetObject - {describe(error)}")
        matched = False
    finally:
        if saved.get("VersionId"):
            target["VersionId"] = saved["VersionId"]
        try:
            s3.delete_object(**target, IfMatch=saved["ETag"])
            print(f"{prefix}/ DeleteObject - OK")
        except (BotoCoreError, ClientError) as error:
            print(f"Cleanup required for {key} - {describe(error)}")
            matched = False
    return matched


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--objects", action="store_true", help="Write and delete two tiny S3 probes")
    args = parser.parse_args()
    cfg = Settings()
    session = cfg.aws_session()
    network = Config(connect_timeout=4, read_timeout=10, retries={"total_max_attempts": 2})
    sts = session.client("sts", config=network)
    s3 = session.client("s3", config=network)
    bedrock = session.client("bedrock", config=network)
    transcribe = session.client("transcribe", config=network)
    identity = probe("STS GetCallerIdentity", lambda: sts.get_caller_identity()["Account"] == cfg.aws_account_id)
    location = probe("S3 GetBucketLocation", lambda: s3.get_bucket_location(
        Bucket=cfg.s3_bucket_name)["LocationConstraint"])
    if not identity or location != cfg.aws_region:
        print("Sydney identity or bucket check failed. Object checks skipped.")
        return 1

    ok = True
    # Exercise actual browser origins without needing bucket administration rights.
    endpoint = f"https://{cfg.s3_bucket_name}.s3.{cfg.aws_region}.amazonaws.com/"
    for origin in ("http://127.0.0.1:5173", "http://localhost:5173"):
        request = Request(endpoint, method="OPTIONS", headers={
            "Origin": origin, "Access-Control-Request-Method": "POST"})
        try:
            with urlopen(request, timeout=8) as response:
                allowed = response.headers.get("Access-Control-Allow-Origin") == origin
        except URLError:
            allowed = False
        print(f"S3 POST CORS {origin} - {allowed}")
        ok = allowed and ok
    if args.objects:
        for prefix in ("clips", "results"):
            ok = check_object(s3, cfg.s3_bucket_name, prefix) and ok

    try:
        transcribe.get_transcription_job(TranscriptionJobName="andaaz-probe-" + token_hex(16))
    except ClientError as error:
        if missing_probe_job(error):
            print("Transcribe GetTranscriptionJob - access OK (expected missing test job)")
        else:
            print("Transcribe GetTranscriptionJob - " + describe(error))
            ok = False
    probe("Bedrock Sydney direct catalog", lambda: [
        m["modelId"] for m in bedrock.list_foundation_models(byProvider="Amazon")["modelSummaries"]
        if m["modelId"] == cfg.bedrock_model_id and "ON_DEMAND" in m["inferenceTypesSupported"]])

    def availability():
        response = bedrock.get_foundation_model_availability(modelId=cfg.bedrock_model_id)
        return {k: response.get(k) for k in ("authorizationStatus", "regionAvailability")}

    probe("Bedrock model availability", availability)
    print("No model invocation, transcription submission or account changes.")
    return 0 if ok else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (BotoCoreError, ClientError) as error:
        print(describe(error))
        sys.exit(1)
