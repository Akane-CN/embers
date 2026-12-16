# The Embers operator stack: Fiber's fnn and the operator's TypeScript services in one image.
# deploy/compose.yml runs it twice, as the operator container and as the LSP container.
# Pulled from GHCR and the public ECR mirror of Docker Hub images: Docker Hub throttles anonymous pulls.
FROM ghcr.io/nervosnetwork/fiber:0.10.1 AS fiber

FROM public.ecr.aws/docker/library/node:22-bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git libstdc++6 tini \
    && rm -rf /var/lib/apt/lists/*
COPY --from=fiber /usr/local/bin/fnn /usr/local/bin/fnn
COPY --from=fiber /usr/local/bin/fnn-cli /usr/local/bin/fnn-cli
COPY --from=fiber /usr/local/share/fiber/config /opt/fiber/config

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY operator ./operator
COPY game/src ./game/src
COPY contracts/deployments ./contracts/deployments
COPY deploy ./deploy

ENTRYPOINT ["/usr/bin/tini", "--", "node", "--import", "tsx", "deploy/run.mts"]
