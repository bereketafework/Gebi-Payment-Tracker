# syntax=docker/dockerfile:1.7
# Gebi web dashboard: build the Vite PWA, serve it from unprivileged nginx on :8080.

# ---- build ---------------------------------------------------------------------------------------
FROM node:22-alpine AS build
WORKDIR /app
ENV CI=true
COPY package.json package-lock.json .npmrc ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
# Optional cross-origin API/socket. Empty (default) = same origin: /api/v1 and /rt over /socket.io.
ARG VITE_API_URL=""
ARG VITE_SOCKET_URL=""
ENV VITE_API_URL=${VITE_API_URL} VITE_SOCKET_URL=${VITE_SOCKET_URL}
RUN npm run build

# ---- runtime -------------------------------------------------------------------------------------
FROM nginxinc/nginx-unprivileged:1.31-alpine AS runtime
LABEL org.opencontainers.image.title="gebi-web" \
      org.opencontainers.image.description="Gebi web dashboard (React PWA)"
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
USER 101
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
