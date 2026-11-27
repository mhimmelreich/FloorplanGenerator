FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build
RUN mkdir -p /data/debug /data/assets
ENV PORT=3000
EXPOSE 3000
CMD ["npm", "start"]
