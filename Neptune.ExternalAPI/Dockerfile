#See https://aka.ms/customizecontainer to learn how to customize your debug container and how Visual Studio uses this Dockerfile to build your images for faster debugging.

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS base
USER app
WORKDIR /app
EXPOSE 8080
EXPOSE 8081

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
ARG BUILD_CONFIGURATION=Release
# Schemoto.For.STJ (referenced by Neptune.EFModels) comes from the private sitkatech Azure Artifacts
# feed listed in NuGet.Config. The token that can read it is the build secret `nuget_pat`
# (ESA_NUGET_PAT in the compose files), mounted only for the commands that restore packages, so it
# is never written to an image layer, the image history or the build cache. NuGet picks it up
# from its built-in per-source variable. Needs BuildKit, Docker's default builder.
WORKDIR /src
COPY ["NuGet.Config", "./"]
COPY ["Neptune.ExternalAPI/Neptune.ExternalAPI.csproj" , "Neptune.ExternalAPI/"]

RUN --mount=type=secret,id=nuget_pat \
    NuGetPackageSourceCredentials_sitkatech="Username=build;Password=$(cat /run/secrets/nuget_pat 2>/dev/null)" \
    dotnet restore "./Neptune.ExternalAPI/./Neptune.ExternalAPI.csproj"
COPY . .
WORKDIR "/src/Neptune.ExternalAPI"
RUN --mount=type=secret,id=nuget_pat \
    NuGetPackageSourceCredentials_sitkatech="Username=build;Password=$(cat /run/secrets/nuget_pat 2>/dev/null)" \
    dotnet build "./Neptune.ExternalAPI.csproj" -c $BUILD_CONFIGURATION -o /app/build

FROM build AS publish
ARG BUILD_CONFIGURATION=Release
RUN --mount=type=secret,id=nuget_pat \
    NuGetPackageSourceCredentials_sitkatech="Username=build;Password=$(cat /run/secrets/nuget_pat 2>/dev/null)" \
    dotnet publish "./Neptune.ExternalAPI.csproj" -c $BUILD_CONFIGURATION -o /app/publish /p:UseAppHost=false

FROM base AS final
WORKDIR /app
COPY --from=publish /app/publish .
ENTRYPOINT ["dotnet", "Neptune.ExternalAPI.dll"]
