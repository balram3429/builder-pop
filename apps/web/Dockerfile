FROM node:20-alpine AS builder
WORKDIR /app
ARG NEXUS_API_BASE_URL=http://127.0.0.1:8000
ARG NEXUS_PUBLIC_BASE_URL=
ENV NEXUS_API_BASE_URL=$NEXUS_API_BASE_URL
ENV NEXUS_PUBLIC_BASE_URL=$NEXUS_PUBLIC_BASE_URL
COPY package.json ./
RUN npm install --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app ./
ENV PORT=3000
EXPOSE 3000
CMD ["sh", "-c", "npx next start -p ${PORT:-3000}"]
