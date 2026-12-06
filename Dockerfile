# Fantasim is a static site: build it with Node, serve it with nginx.
FROM node:22-alpine AS build
WORKDIR /app
# Everything is copied before the install so a new workspace package can never be missed here.
COPY . .
RUN npm ci
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
