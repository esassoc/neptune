#See https://aka.ms/customizecontainer to learn how to customize your debug container and how Visual Studio uses this Dockerfile to build your images for faster debugging.

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS base
USER app
WORKDIR /app
EXPOSE 8080
EXPOSE 8081

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
ARG BUILD_CONFIGURATION=Release
# Schemoto.For.STJ (referenced by Neptune.Models) comes from the private sitkatech Azure Artifacts
# feed listed in NuGet.Config. `pat` is a token that can read that feed; NuGet picks it up from its
# built-in per-source variable. This stage is not part of the final image.
ARG pat
ENV NuGetPackageSourceCredentials_sitkatech="Username=build;Password=${pat}"
WORKDIR /src
COPY ["NuGet.Config", "./"]
COPY ["Neptune.ExternalAPI/Neptune.ExternalAPI.csproj" , "Neptune.ExternalAPI/"]

RUN dotnet restore "./Neptune.ExternalAPI/./Neptune.ExternalAPI.csproj"
COPY . .
WORKDIR "/src/Neptune.ExternalAPI"
RUN dotnet build "./Neptune.ExternalAPI.csproj" -c $BUILD_CONFIGURATION -o /app/build

FROM build AS publish
ARG BUILD_CONFIGURATION=Release
RUN dotnet publish "./Neptune.ExternalAPI.csproj" -c $BUILD_CONFIGURATION -o /app/publish /p:UseAppHost=false

FROM base AS final
WORKDIR /app
COPY --from=publish /app/publish .
ENTRYPOINT ["dotnet", "Neptune.ExternalAPI.dll"]
