FROM node:20-alpine AS deps
RUN apk add --no-cache libc6-compat
# Work inside web app directory
WORKDIR /app/web
# With build context at repo root, copy web's package manifests
COPY web/package.json web/package-lock.json* ./
RUN npm install

FROM node:20-alpine AS builder
# Build from within web directory
WORKDIR /app/web
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/web/node_modules ./node_modules
# Copy web app source
COPY web ./
# Also copy repo src for runtime dynamic imports used by API routes
COPY src /app/src
RUN npm run build

FROM node:20-alpine AS runner
# Run from web directory to align with Next standalone output
WORKDIR /app/web
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

RUN addgroup -g 1001 -S nodejs && adduser -S nextjs -u 1001

# Copy Next standalone output
COPY --from=builder /app/web/.next/standalone ./
COPY --from=builder /app/web/.next/static ./.next/static
COPY --from=builder /app/web/public ./public
# Ensure shared src/ is available for dynamic imports at runtime
COPY --from=builder /app/src /app/src
COPY --from=builder /app/src ./src

USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
