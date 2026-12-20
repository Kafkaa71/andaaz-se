from secrets import compare_digest
from typing import Literal

from botocore.exceptions import BotoCoreError, ClientError, NoCredentialsError
from fastapi import APIRouter, Header, HTTPException

from app.schemas.transcription import Job, JobResult, Transcript, RecipeDraft
from app.schemas.recipe import RecipeResponse, UploadReservation
from app.services.cooking import CookingStore, RecipeTableNotConfiguredError
from app.services.nova import TransientLLMError
from app.services.recipe import draft_recipe
from app.vision.illustrate import Chapter, illustrate
from urllib.error import HTTPError
from app.vision.fusion import combine
from app.vision.compare import Pair, Feedback, compare
from app.vision.actions import VisualRequest, analyse, preview, ClipDownloadError
from botocore import exceptions as sdk
from app.vision.captions import CaptionQueue


def visual_error(error):
    # Only return categories. AWS messages may include customer data.
    info = error.response["Error"]
    if info["Code"] == "ValidationException":
        message = info.get("Message", "").lower()
        for category, keywords in (
            ("MODEL", ("inference profile", "on-demand", "model identifier", "model id")),
            ("IMAGE", ("image", "jpeg", "resolution")),
            ("SIZE", ("too long", "too large", "token limit", "input length")),
            ("CONTENT", ("content", "messages", "text block")),
        ):
            if any(word in message for word in keywords):
                return "BEDROCK_VALIDATION_" + category
    return "BEDROCK_" + info["Code"]


def transport_error(error):
    if isinstance(error, sdk.ReadTimeoutError):
        return "BEDROCK_TIMEOUT"
    if isinstance(error, sdk.SSLError):
        return "BEDROCK_TLS"
    if isinstance(error, (sdk.NoCredentialsError, sdk.PartialCredentialsError, sdk.CredentialRetrievalError)):
        return "BEDROCK_AUTH"
    if isinstance(error, sdk.ParamValidationError):
        return "BEDROCK_REQUEST"
    if isinstance(error, (sdk.ConnectionError, sdk.HTTPClientError)):
        return "BEDROCK_CONNECTION"
    return "BEDROCK_UNAVAILABLE"


def job_routes(settings, service, captions: CaptionQueue | None = None, cooking: CookingStore | None = None):
    router = APIRouter(prefix="/internal")
    caption_queue = captions or CaptionQueue()
    cooking_store = cooking or CookingStore.from_settings(settings)

    def authenticate(authorization):
        expected = "Bearer " + settings.worker_token.get_secret_value()
        if not compare_digest(authorization.encode(), expected.encode()):
            raise HTTPException(401, "WORKER_AUTH")

    @router.get("/access")
    def access(authorization: str = Header(default="")):
        authenticate(authorization)
        try:
            service.check_access()
            return {"readProbe": "accepted", "bucket": settings.s3_bucket_name,
                    "region": settings.aws_region}
        except ClientError as error:
            if "service control policy" in error.response["Error"].get("Message", "").lower():
                raise HTTPException(403, "TRANSCRIBE_POLICY") from None
            raise HTTPException(403, "AWS_ACCESS") from None
        except BotoCoreError:
            raise HTTPException(503, "AWS_UNAVAILABLE") from None

    @router.post("/transcribe/{action}", response_model_exclude_none=True)
    def transcribe(action: Literal["start", "poll", "delete"], job: Job,
                   authorization: str = Header(default="")) -> JobResult:
        authenticate(authorization)
        if job.bucket != settings.s3_bucket_name or job.region != settings.aws_region:
            raise HTTPException(409, "WORKER_CONFIG")
        try:
            if action == "start":
                return service.start(job)
            if action == "delete":
                return service.delete(job)
            return service.poll(job)
        except ClientError as error:
            code = error.response["Error"]["Code"]
            if error.operation_name == "DeleteTranscriptionJob" and code in {"AccessDenied", "AccessDeniedException"}:
                raise HTTPException(403, "TRANSCRIBE_DELETE_DENIED") from None
            if code in {"AccessDenied", "AccessDeniedException", "InvalidClientTokenId",
                        "ExpiredToken", "UnrecognizedClientException"}:
                raise HTTPException(403, "AWS_ACCESS") from None
            if code in {"BadRequestException", "ValidationException"}:
                raise HTTPException(422, "AWS_REJECTED") from None
            raise HTTPException(503, "AWS_UNAVAILABLE") from None
        except NoCredentialsError:
            raise HTTPException(403, "AWS_ACCESS") from None
        except BotoCoreError:
            raise HTTPException(503, "AWS_UNAVAILABLE") from None
        except (KeyError, ValueError, IndexError, TypeError, AttributeError):
            raise HTTPException(422, "INVALID_TRANSCRIPT") from None

    @router.post("/captions/{action}", response_model_exclude_none=True)
    def extract_captions(action: Literal["start", "poll"], job: Job,
                         authorization: str = Header(default="")) -> JobResult:
        authenticate(authorization)
        if job.bucket != settings.s3_bucket_name or job.region != settings.aws_region:
            raise HTTPException(409, "WORKER_CONFIG")
        try:
            return caption_queue.poll(service.s3, job)
        except ClientError as error:
            code = error.response["Error"]["Code"]
            if code in {"AccessDenied", "AccessDeniedException", "InvalidClientTokenId",
                        "ExpiredToken", "UnrecognizedClientException"}:
                raise HTTPException(403, "AWS_ACCESS") from None
            if code in {"NoSuchKey", "404"}:
                raise HTTPException(404, "MISSING_OBJECT") from None
            raise HTTPException(503, "AWS_UNAVAILABLE") from None
        except NoCredentialsError:
            raise HTTPException(403, "AWS_ACCESS") from None
        except BotoCoreError:
            raise HTTPException(503, "AWS_UNAVAILABLE") from None
        except ValueError:
            raise HTTPException(422, "INVALID_MEDIA") from None

    @router.post("/compare")
    def compare_food(pair: Pair, authorization: str = Header(default="")) -> Feedback:
        authenticate(authorization)
        try:
            return compare(settings, pair)
        except (ClientError, BotoCoreError):
            raise HTTPException(503, "BEDROCK_UNAVAILABLE") from None
        except (KeyError, ValueError, IndexError, TypeError, AttributeError) as error:
            print("Visual validation failure:", type(error).__name__, str(error)[:400], flush=True)
            raise HTTPException(422, "INVALID_VISUAL") from None
        except TransientLLMError as error:
            print(
                f"LLM transient failure after {error.attempts} attempts: status={error.status}",
                flush=True,
            )
            raise HTTPException(
                503,
                {
                    "code": error.code,
                    "message": str(error),
                    "upstreamStatus": error.status,
                    "attempts": error.attempts,
                },
            ) from None
        except RuntimeError as error:
            print("LLM config/runtime failure:", type(error).__name__, flush=True)
            raise HTTPException(503, "GEMINI_UNAVAILABLE" if settings.llm_provider == "gemini" else "BEDROCK_UNAVAILABLE") from None
        except Exception as error:
            print("LLM invocation failure:", type(error).__name__, str(error)[:160], flush=True)
            raise HTTPException(502, "GEMINI_ERROR" if settings.llm_provider == "gemini" else "BEDROCK_UNAVAILABLE") from None

    @router.post("/english")
    def translate(transcript: Transcript, authorization: str = Header(default="")):
        authenticate(authorization)
        if not transcript.words or len(transcript.words) > 5000:
            raise HTTPException(422, "INVALID_TRANSCRIPT")
        try:
            from app.services.english import english
            return english(transcript)
        except Exception as error:
            print("Local translation failed:", type(error).__name__, flush=True)
            raise HTTPException(503, "TRANSLATION_UNAVAILABLE") from None

    @router.get("/art")
    def art_status(authorization: str = Header(default="")):
        authenticate(authorization)
        return {"enabled": bool(settings.story_image_key), "model": settings.story_image_model}

    @router.post("/art")
    def art(chapter: Chapter, authorization: str = Header(default="")):
        authenticate(authorization)
        if not settings.story_image_key:
            raise HTTPException(503, "IMAGE_KEY_MISSING")
        try:
            return illustrate(settings, chapter)
        except ClientError as error:
            raise HTTPException(409, visual_error(error)) from None
        except HTTPError as error:
            raise HTTPException(409, "IMAGE_HTTP_" + str(error.code)) from None
        except Exception:
            raise HTTPException(422, "ILLUSTRATION_FAILED") from None

    @router.post("/motion")
    def motion(request: VisualRequest, authorization: str = Header(default="")):
        return process_visual(request, authorization, preview_only=True)

    @router.post("/visual")
    def visual(request: VisualRequest, authorization: str = Header(default="")):
        return process_visual(request, authorization, preview_only=False)

    @router.post("/combined")
    def combined(request: VisualRequest, authorization: str = Header(default="")):
        return process_visual(request, authorization, preview_only=False, fusion=True)

    def process_visual(request, authorization, preview_only, fusion=False):
        authenticate(authorization)
        if request.job.bucket != settings.s3_bucket_name or request.job.region != settings.aws_region:
            raise HTTPException(409, "WORKER_CONFIG")
        try:
            if fusion:
                return combine(settings, service.s3, request)
            if preview_only:
                return preview(service.s3, request)
            return analyse(settings, service.s3, request)
        except ClipDownloadError:
            raise HTTPException(503, "CLIP_DOWNLOAD") from None
        except ClientError as error:
            if error.operation_name != "Converse":
                raise HTTPException(409, "MISSING_OBJECT" if error.response["Error"]["Code"] in
                                    {"NoSuchKey", "404"} else "AWS_ACCESS") from None
            raise HTTPException(409, visual_error(error)) from None
        except BotoCoreError as error:
            print("Visual SDK failure:", type(error).__name__, flush=True)
            raise HTTPException(503, transport_error(error)) from None
        except (KeyError, ValueError, IndexError, TypeError, AttributeError) as error:
            print("Visual validation failure:", type(error).__name__, str(error)[:400], flush=True)
            raise HTTPException(422, "INVALID_VISUAL") from None
        except TransientLLMError as error:
            print(
                f"LLM transient failure after {error.attempts} attempts: status={error.status}",
                flush=True,
            )
            raise HTTPException(
                503,
                {
                    "code": error.code,
                    "message": str(error),
                    "upstreamStatus": error.status,
                    "attempts": error.attempts,
                },
            ) from None
        except RuntimeError as error:
            print("LLM config/runtime failure:", type(error).__name__, flush=True)
            raise HTTPException(503, "GEMINI_UNAVAILABLE" if settings.llm_provider == "gemini" else "BEDROCK_UNAVAILABLE") from None
        except Exception as error:
            print("LLM invocation failure:", type(error).__name__, str(error)[:160], flush=True)
            raise HTTPException(502, "GEMINI_ERROR" if settings.llm_provider == "gemini" else "BEDROCK_UNAVAILABLE") from None

    @router.put("/uploads/{job_id}")
    def put_upload(job_id: str, reservation: UploadReservation, authorization: str = Header(default="")):
        authenticate(authorization)
        try:
            return cooking_store.put_upload(job_id, reservation)
        except RecipeTableNotConfiguredError:
            raise HTTPException(503, "RECIPE_TABLE_UNCONFIGURED") from None
        except ClientError:
            raise HTTPException(502, "DYNAMODB_ERROR") from None
        except BotoCoreError:
            raise HTTPException(503, "DYNAMODB_UNAVAILABLE") from None

    @router.delete("/uploads/{job_id}", status_code=204)
    def delete_upload(job_id: str, authorization: str = Header(default="")):
        authenticate(authorization)
        try:
            cooking_store.delete_upload(job_id)
        except RecipeTableNotConfiguredError:
            raise HTTPException(503, "RECIPE_TABLE_UNCONFIGURED") from None
        except ClientError:
            raise HTTPException(502, "DYNAMODB_ERROR") from None
        except BotoCoreError:
            raise HTTPException(503, "DYNAMODB_UNAVAILABLE") from None

    @router.put("/recipes/{recipe_id}")
    def put_recipe(recipe_id: str, recipe: RecipeResponse, authorization: str = Header(default="")):
        authenticate(authorization)
        try:
            return cooking_store.put_recipe(recipe_id, recipe)
        except RecipeTableNotConfiguredError:
            raise HTTPException(503, "RECIPE_TABLE_UNCONFIGURED") from None
        except ClientError:
            raise HTTPException(502, "DYNAMODB_ERROR") from None
        except BotoCoreError:
            raise HTTPException(503, "DYNAMODB_UNAVAILABLE") from None

    @router.get("/recipes/{recipe_id}")
    def get_recipe_record(recipe_id: str, authorization: str = Header(default="")):
        authenticate(authorization)
        try:
            record = cooking_store.get_recipe(recipe_id)
            if record is None:
                raise HTTPException(404, "RECIPE_NOT_FOUND")
            return record
        except RecipeTableNotConfiguredError:
            raise HTTPException(503, "RECIPE_TABLE_UNCONFIGURED") from None
        except ClientError:
            raise HTTPException(502, "DYNAMODB_ERROR") from None
        except BotoCoreError:
            raise HTTPException(503, "DYNAMODB_UNAVAILABLE") from None

    @router.delete("/recipes/{recipe_id}", status_code=204)
    def delete_recipe_record(recipe_id: str, authorization: str = Header(default="")):
        authenticate(authorization)
        try:
            cooking_store.delete_recipe(recipe_id)
        except RecipeTableNotConfiguredError:
            raise HTTPException(503, "RECIPE_TABLE_UNCONFIGURED") from None
        except ClientError:
            raise HTTPException(502, "DYNAMODB_ERROR") from None
        except BotoCoreError:
            raise HTTPException(503, "DYNAMODB_UNAVAILABLE") from None

    @router.post("/recipe")
    def recipe(transcript: Transcript, authorization: str = Header(default="")) -> RecipeDraft:
        authenticate(authorization)
        try:
            return draft_recipe(settings, transcript)
        except ClientError as error:
            code = error.response["Error"]["Code"]
            if code in {"AccessDeniedException", "ValidationException", "ThrottlingException",
                        "ResourceNotFoundException", "ModelNotReadyException"}:
                raise HTTPException(409, "BEDROCK_" + code) from None
            raise HTTPException(503, "BEDROCK_UNAVAILABLE") from None
        except BotoCoreError:
            raise HTTPException(503, "BEDROCK_UNAVAILABLE") from None
        except (KeyError, ValueError, IndexError, TypeError, AttributeError):
            raise HTTPException(422, "INVALID_RECIPE") from None

    return router
