FROM node:24.22.1-bookworm-slim@sha256:be8204d4bd327363357f532187b752ff62759c31bedf98e9e18fc08c9cbd605c
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY src ./src
COPY data ./data
COPY scripts/deployment/provision-service-areas.js ./scripts/deployment/provision-service-areas.js
COPY scripts/deployment/ensure-indexes.js ./scripts/deployment/ensure-indexes.js
COPY scripts/deployment/provision-workflows.js ./scripts/deployment/provision-workflows.js
COPY scripts/deployment/run-batch-a.js scripts/deployment/batch-a-approval.js ./scripts/deployment/
COPY scripts/deployment/run-unified-migration.js scripts/deployment/unified-migration-approval.js ./scripts/deployment/
COPY scripts/deployment/run-delegated-migration.js scripts/deployment/delegated-execution-approval.js ./scripts/deployment/
COPY scripts/deployment/provision-demo-catalog.js ./scripts/deployment/provision-demo-catalog.js
COPY scripts/deployment/provision-storefront-catalog.js ./scripts/deployment/provision-storefront-catalog.js
COPY scripts/deployment/provision-storefront-directory.js ./scripts/deployment/provision-storefront-directory.js
COPY scripts/seeds/registration-policies.js ./scripts/seeds/registration-policies.js
COPY scripts/migrations/leash-handling-policy.js ./scripts/migrations/leash-handling-policy.js
USER node
CMD ["node", "src/server.js"]
