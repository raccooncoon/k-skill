FROM node:18-alpine

RUN apk add --no-cache python3 make g++

WORKDIR /app

COPY package.json ./
RUN npm install --production && apk del python3 make g++

COPY src/ ./src/
COPY public/ ./public/

RUN mkdir -p /app/data

EXPOSE 4030

CMD ["node", "src/server.js"]
