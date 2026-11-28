FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build
RUN mkdir -p /data/debug /data/assets
# Version für die Statusleiste: APP_VERSION=$(sh scripts/version.sh) docker compose up -d --build
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION
ENV PORT=3000
EXPOSE 3000
CMD ["npm", "start"]
