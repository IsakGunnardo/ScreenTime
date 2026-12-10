# En container: .NET-backend som också serverar webbversionen av appen.

# ---------- Webbapp (Expo web export) ----------
FROM node:22-bookworm-slim AS web
WORKDIR /app
COPY app/package.json app/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY app/ ./
# Offline: hoppa över Expos onlinekontroller, de behövs inte för en export.
RUN EXPO_OFFLINE=1 npx expo export --platform web --output-dir /web

# ---------- Backend ----------
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS api
WORKDIR /src
COPY backend/ScreenTime.Api/ScreenTime.Api.csproj ScreenTime.Api/
RUN dotnet restore ScreenTime.Api/ScreenTime.Api.csproj
COPY backend/ScreenTime.Api/ ScreenTime.Api/
RUN dotnet publish ScreenTime.Api/ScreenTime.Api.csproj -c Release -o /out --no-restore

# ---------- Kör ----------
FROM mcr.microsoft.com/dotnet/aspnet:10.0
# tzdata behövs för att "idag" ska räknas i Europe/Stockholm.
USER root
RUN apt-get update \
 && apt-get install -y --no-install-recommends tzdata \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=api /out .
COPY --from=web /web ./wwwroot
# data/ (databas, foton, signeringsnyckel) monteras som volym. Skapas här så att volymen ärver rätt ägare.
RUN mkdir -p /app/data && chown -R app:app /app/data
USER app
ENV ASPNETCORE_URLS=http://+:5080 \
    TZ=Europe/Stockholm
EXPOSE 5080
ENTRYPOINT ["dotnet", "ScreenTime.Api.dll"]
