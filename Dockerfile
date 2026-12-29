FROM node:24-slim
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server ./server
COPY public ./public
COPY content ./content

ENV PORT=3000 DATA_DIR=/tmp/adhoori
EXPOSE 3000
CMD ["node", "server/index.js"]
