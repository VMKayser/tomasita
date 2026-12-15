"""Centralized configuration for CuidaVoz backend (local and AWS Lambda)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Settings:
    app_mode: str
    aws_region: str
    bedrock_model_id: str
    bedrock_embed_model_id: str
    polly_voice_id: str
    s3_media_bucket: str
    patients_table: str
    medications_table: str
    dose_events_table: str
    sns_topic_arn: str
    step_function_arn: str
    scheduler_role_arn: str
    connect_instance_id: str
    connect_contact_flow_id: str
    connect_source_phone: str
    local_data_dir: Path
    sample_assets_dir: Path
    knowledge_base_dir: Path
    default_patient_id: str = "rosa-martinez-demo"
    default_demo_wait_seconds: int = 25

    @classmethod
    def from_env(cls) -> "Settings":
        backend_root = Path(__file__).resolve().parent.parent
        default_local_dir = backend_root / "local_data"
        sample_assets_dir = backend_root / "sample_assets"
        knowledge_base_dir = backend_root / "knowledge_base"

        s3_bucket = os.getenv("S3_MEDIA_BUCKET", "").strip()
        patients_table = os.getenv("PATIENTS_TABLE", "").strip()
        explicit_mode = os.getenv("APP_MODE", "").strip().lower()
        if explicit_mode in ("aws", "local"):
            app_mode = explicit_mode
        else:
            app_mode = "aws" if (s3_bucket and patients_table) else "local"

        local_dir_env = os.getenv("LOCAL_DATA_DIR", "").strip()
        local_data_dir = Path(local_dir_env) if local_dir_env else default_local_dir

        return cls(
            app_mode=app_mode,
            aws_region=os.getenv("AWS_REGION", "us-east-2").strip(),
            bedrock_model_id=os.getenv("BEDROCK_MODEL_ID", "us.amazon.nova-lite-v1:0").strip(),
            bedrock_embed_model_id=os.getenv("BEDROCK_EMBED_MODEL_ID", "amazon.titan-embed-text-v2:0").strip(),
            polly_voice_id=os.getenv("POLLY_VOICE_ID", "Mia").strip(),
            s3_media_bucket=s3_bucket,
            patients_table=patients_table,
            medications_table=os.getenv("MEDICATIONS_TABLE", "").strip(),
            dose_events_table=os.getenv("DOSE_EVENTS_TABLE", "").strip(),
            sns_topic_arn=os.getenv("SNS_TOPIC_ARN", "").strip(),
            step_function_arn=os.getenv("STEP_FUNCTION_ARN", "").strip(),
            scheduler_role_arn=os.getenv("SCHEDULER_ROLE_ARN", "").strip(),
            connect_instance_id=os.getenv("CONNECT_INSTANCE_ID", "").strip(),
            connect_contact_flow_id=os.getenv("CONNECT_CONTACT_FLOW_ID", "").strip(),
            connect_source_phone=os.getenv("CONNECT_SOURCE_PHONE", "").strip(),
            local_data_dir=local_data_dir,
            sample_assets_dir=sample_assets_dir,
            knowledge_base_dir=knowledge_base_dir,
        )

    @property
    def is_aws(self) -> bool:
        return self.app_mode == "aws"

    @property
    def has_connect(self) -> bool:
        return bool(
            self.is_aws
            and self.connect_instance_id
            and self.connect_contact_flow_id
            and self.connect_source_phone
        )
