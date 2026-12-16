FROM node:24-slim
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm exec eve build
ARG SOURCE_COMMIT=dev
RUN echo "woo-sales-$(echo "$SOURCE_COMMIT" | cut -c1-12)" > /app/BUILD_VERSION
ENV PORT=3000
EXPOSE 3000
CMD ["sh", "-c", "export WORKFLOW_POSTGRES_DEPLOYMENT_ID=\"$(cat /app/BUILD_VERSION)\" && echo \"build version: $WORKFLOW_POSTGRES_DEPLOYMENT_ID\" && pnpm exec bootstrap && pnpm exec eve start --host 0.0.0.0"]