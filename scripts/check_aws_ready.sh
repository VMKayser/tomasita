#!/usr/bin/env bash
set -euo pipefail

# Preflight verification before running ./scripts/deploy_aws.sh on a fresh AWS project.
export PATH="$HOME/.local/bin:$PATH"
export AWS_PROFILE="${AWS_PROFILE:-cuidavoz}"
AWS_REGION="${AWS_REGION:-us-east-2}"
BEDROCK_MODEL_ID="${BEDROCK_MODEL_ID:-us.amazon.nova-lite-v1:0}"

echo "================================================================="
echo "CuidaVoz — Verificacion de Cuenta y Servicios AWS (${AWS_REGION})"
echo "================================================================="

if ! command -v aws >/dev/null 2>&1; then
  echo "[FAIL] AWS CLI v2 no esta instalado."
  echo "Instalar en Linux:"
  echo "  curl -sS https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip -o /tmp/awscliv2.zip && unzip -q /tmp/awscliv2.zip -d /tmp && sudo /tmp/aws/install"
  exit 1
fi
echo "[OK] $(aws --version)"

if ! IDENTITY_JSON="$(aws sts get-caller-identity --output json 2>/dev/null)"; then
  echo "[FAIL] Credenciales AWS no configuradas o expiradas. Ejecuta: aws configure"
  exit 1
fi
ACCOUNT_ID="$(echo "${IDENTITY_JSON}" | python3 -c "import json,sys; print(json.load(sys.stdin)['Account'])")"
ARN="$(echo "${IDENTITY_JSON}" | python3 -c "import json,sys; print(json.load(sys.stdin)['Arn'])")"
echo "[OK] Identidad activa: ${ARN} (Cuenta: ${ACCOUNT_ID})"

echo ""
echo "==> Verificando disponibilidad de servicios clave..."
check_cmd() {
  local label="$1"
  shift
  if "$@" >/dev/null 2>&1; then
    echo "[OK] ${label}"
  else
    echo "[WARN] ${label} — verifica permisos IAM o activacion de cuenta para este servicio."
  fi
}

check_cmd "Amazon S3" aws s3api list-buckets --region "${AWS_REGION}"
check_cmd "Amazon DynamoDB" aws dynamodb list-tables --region "${AWS_REGION}" --max-items 1
check_cmd "Amazon SNS" aws sns list-topics --region "${AWS_REGION}"
check_cmd "AWS Step Functions" aws stepfunctions list-state-machines --region "${AWS_REGION}" --max-results 1
check_cmd "Amazon Polly (voz Mia)" aws polly describe-voices --region "${AWS_REGION}" --language-code es-MX
check_cmd "Amazon Translate" aws translate list-languages --region "${AWS_REGION}"

echo ""
echo "==> Verificando Amazon Bedrock (${BEDROCK_MODEL_ID})..."
if aws bedrock-runtime converse \
  --region "${AWS_REGION}" \
  --model-id "${BEDROCK_MODEL_ID}" \
  --messages '[{"role":"user","content":[{"text":"Responde solo OK"}]}]' \
  --inference-config '{"maxTokens":10,"temperature":0}' >/dev/null 2>&1; then
  echo "[OK] Amazon Bedrock respondio correctamente con ${BEDROCK_MODEL_ID}"
else
  echo "[WARN] No se pudo invocar ${BEDROCK_MODEL_ID} en ${AWS_REGION}."
  echo "       Si es una cuenta AWS nueva:"
  echo "       1) Abre la consola AWS -> Amazon Bedrock -> Model access (o Playground) en ${AWS_REGION}."
  echo "       2) Habilita/prueba Amazon Nova Lite (y/o envia una primera invocacion en Bedrock Playground)."
  echo "       3) Tambien puedes cambiar el modelo al desplegar: BEDROCK_MODEL_ID=amazon.nova-lite-v1:0 ./scripts/deploy_aws.sh"
fi

echo ""
echo "================================================================="
echo "Siguiente paso para desplegar la aplicacion publica en AWS:"
echo "  CAREGIVER_EMAIL=\"tu_correo@ejemplo.com\" ./scripts/deploy_aws.sh"
echo "================================================================="
