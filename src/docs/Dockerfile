# SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
#
# SPDX-License-Identifier: AGPL-3.0-only

FROM node:26-slim AS build-stage

WORKDIR /app

COPY package.json package-lock.json ./

RUN npm ci

COPY . .

RUN npm run docs:build

FROM nginx:1.30-alpine AS production-stage
LABEL org.opencontainers.image.source="https://github.com/bangunindo/patrolli" \
      org.opencontainers.image.licenses="AGPL-3.0-only"

# The base image's welcome page would answer /index.html.
RUN rm /usr/share/nginx/html/index.html

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build-stage /app/.vitepress/dist /usr/share/nginx/html/docs

EXPOSE 80
