#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/bin:$PATH"
export AWS_PROFILE="${AWS_PROFILE:-cuidavoz}"
STACK_NAME="${STACK_NAME:-cuidavoz-hackathon}"
PROJECT_NAME="${PROJECT_NAME:-cuidavoz}"
AWS_REGION="${AWS_REGION:-us-east-2}"

ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
ARTIFACTS_BUCKET="${PROJECT_NAME}-artifacts-${ACCOUNT_ID}-${AWS_REGION}"

echo "==> Obteniendo buckets del stack ${STACK_NAME}..."
FRONTEND_BUCKET="$(aws cloudformation describe-stacks --region "${AWS_REGION}" --stack-name "${STACK_NAME}" --query "Stacks[0].Outputs[?OutputKey=='FrontendBucketName'].OutputValue" --output text 2>/dev/null || true)"
MEDIA_BUCKET="$(aws cloudformation describe-stacks --region "${AWS_REGION}" --stack-name "${STACK_NAME}" --query "Stacks[0].Outputs[?OutputKey=='MediaBucketName'].OutputValue" --output text 2>/dev/null || true)"

for b in "${FRONTEND_BUCKET}" "${MEDIA_BUCKET}" "${ARTIFACTS_BUCKET}"; do
  if [ -n "${b}" ]; then
    echo "==> Vaciando s3://${b}..."
    aws s3 rm "s3://${b}" --recursive --region "${AWS_REGION}" 2>/dev/null || true
  fi
done

echo "==> Eliminando stack CloudFormation ${STACK_NAME}..."
aws cloudformation delete-stack --region "${AWS_REGION}" --stack-name "${STACK_NAME}"
aws cloudformation wait stack-delete-complete --region "${AWS_REGION}" --stack-name "${STACK_NAME}"

if aws s3api head-bucket --bucket "${ARTIFACTS_BUCKET}" 2>/dev/null; then
  aws s3 rb "s3://${ARTIFACTS_BUCKET}" --force --region "${AWS_REGION}" || true
fi

echo "==> Recursos AWS eliminados correctamente."
