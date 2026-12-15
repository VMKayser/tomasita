#!/usr/bin/env bash
set -euo pipefail

# Tomasita 1-command AWS deployment script (CloudFormation + S3 + CloudFront + Lambda + Step Functions)
export PATH="$HOME/.local/bin:$PATH"
export AWS_PROFILE="${AWS_PROFILE:-cuidavoz}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STACK_NAME="${STACK_NAME:-cuidavoz-hackathon}"
PROJECT_NAME="${PROJECT_NAME:-cuidavoz}"
AWS_REGION="${AWS_REGION:-us-east-2}"
BEDROCK_MODEL_ID="${BEDROCK_MODEL_ID:-us.amazon.nova-lite-v1:0}"
POLLY_VOICE_ID="${POLLY_VOICE_ID:-Mia}"
CAREGIVER_EMAIL="${CAREGIVER_EMAIL:-}"

if ! command -v aws >/dev/null 2>&1; then
  echo "ERROR: 'aws' CLI no esta instalado."
  echo "Instalalo en Linux con:"
  echo "  curl -sS https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip -o /tmp/awscliv2.zip && unzip -q /tmp/awscliv2.zip -d /tmp && sudo /tmp/aws/install"
  exit 1
fi

echo "==> Verificando credenciales AWS..."
ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
echo "Cuenta AWS activa: ${ACCOUNT_ID} | Region: ${AWS_REGION}"

ARTIFACTS_BUCKET="${PROJECT_NAME}-artifacts-${ACCOUNT_ID}-${AWS_REGION}"
echo "==> Asegurando bucket de artefactos Lambda: s3://${ARTIFACTS_BUCKET}"
if ! aws s3api head-bucket --bucket "${ARTIFACTS_BUCKET}" 2>/dev/null; then
  if [ "${AWS_REGION}" = "us-east-1" ]; then
    aws s3api create-bucket --bucket "${ARTIFACTS_BUCKET}" --region "${AWS_REGION}"
  else
    aws s3api create-bucket --bucket "${ARTIFACTS_BUCKET}" --region "${AWS_REGION}" \
      --create-bucket-configuration "LocationConstraint=${AWS_REGION}"
  fi
fi

ZIP_NAME="cuidavoz-backend-$(date +%Y%m%d%H%M%S).zip"
ZIP_PATH="/tmp/${ZIP_NAME}"
echo "==> Empaquetando backend Python 3.12 en ${ZIP_PATH}..."
rm -f "${ZIP_PATH}"
(
  cd "${ROOT_DIR}/backend"
  python3 -m zipfile -c "${ZIP_PATH}" src/ sample_assets/ knowledge_base/
)

echo "==> Subiendo artefacto a s3://${ARTIFACTS_BUCKET}/${ZIP_NAME}..."
aws s3 cp "${ZIP_PATH}" "s3://${ARTIFACTS_BUCKET}/${ZIP_NAME}" --region "${AWS_REGION}"
rm -f "${ZIP_PATH}"

echo "==> Desplegando stack CloudFormation '${STACK_NAME}'..."
aws cloudformation deploy \
  --region "${AWS_REGION}" \
  --stack-name "${STACK_NAME}" \
  --template-file "${ROOT_DIR}/infra/template.yaml" \
  --capabilities CAPABILITY_IAM \
  --parameter-overrides \
    ProjectName="${PROJECT_NAME}" \
    BedrockModelId="${BEDROCK_MODEL_ID}" \
    PollyVoiceId="${POLLY_VOICE_ID}" \
    CaregiverEmail="${CAREGIVER_EMAIL}" \
    CodeBucket="${ARTIFACTS_BUCKET}" \
    CodeKey="${ZIP_NAME}"

get_output() {
  aws cloudformation describe-stacks \
    --region "${AWS_REGION}" \
    --stack-name "${STACK_NAME}" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" \
    --output text
}

API_URL="$(get_output ApiBaseUrl)"
FRONTEND_BUCKET="$(get_output FrontendBucketName)"
MEDIA_BUCKET="$(get_output MediaBucketName)"
DIST_ID="$(get_output CloudFrontDistributionId)"
PUBLIC_URL="$(get_output PublicWebUrl)"

echo "==> Sincronizando Base de Conocimiento Clinica RAG en s3://${MEDIA_BUCKET}/knowledge-base/..."
aws s3 cp "${ROOT_DIR}/backend/knowledge_base/clinical_vademecum.json" \
  "s3://${MEDIA_BUCKET}/knowledge-base/clinical_vademecum.json" \
  --content-type "application/json" \
  --region "${AWS_REGION}"

echo "==> Construyendo frontend con VITE_API_BASE_URL=${API_URL}..."
(
  cd "${ROOT_DIR}/frontend"
  npm ci --silent || npm install --silent
  VITE_API_BASE_URL="${API_URL}" npm run build
)

echo "==> Subiendo frontend a s3://${FRONTEND_BUCKET}..."
aws s3 sync "${ROOT_DIR}/frontend/dist" "s3://${FRONTEND_BUCKET}" --delete --region "${AWS_REGION}"

echo "==> Invalidando cache de CloudFront (${DIST_ID})..."
aws cloudfront create-invalidation --distribution-id "${DIST_ID}" --paths "/*" >/dev/null

echo ""
echo "================================================================="
echo "DESPLIEGUE TOMASITA COMPLETADO CON EXITO"
echo "URL Publica Hackathon (CloudFront): ${PUBLIC_URL}"
echo "API Gateway Endpoint:               ${API_URL}"
echo "================================================================="
if [ -n "${CAREGIVER_EMAIL}" ]; then
  echo "NOTA: Revisa tu correo (${CAREGIVER_EMAIL}) y confirma la suscripcion de Amazon SNS."
fi
