#!/usr/bin/env bash
# Restores the solution's NuGet packages, signing in to the private sitkatech feed first (see
# nuget-feed-auth.sh). When az isn't signed in it still restores if the private package is already
# in the local cache, since the feed isn't contacted then. Otherwise it stops with exit code 3 and
# a message, because an unauthenticated restore retries the feed for several minutes before it fails.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKSPACE="$(cd "$SCRIPT_DIR/.." && pwd)"

# shellcheck source=nuget-feed-auth.sh
. "$SCRIPT_DIR/nuget-feed-auth.sh"
if ! neptune_nuget_feed_auth; then
    PACKAGE_CACHE="${NUGET_PACKAGES:-$HOME/.nuget/packages}"
    # The version the project asks for, not just any: after a version bump the feed is needed again.
    SCHEMOTO_VERSION="$(sed -n 's/.*Include="Schemoto\.For\.STJ" Version="\([^"]*\)".*/\1/p' "$WORKSPACE/Neptune.EFModels/Neptune.EFModels.csproj" | tr '[:upper:]' '[:lower:]')"
    if [ -n "$SCHEMOTO_VERSION" ] && [ -d "$PACKAGE_CACHE/schemoto.for.stj/$SCHEMOTO_VERSION" ]; then
        echo "Not signed in to the private NuGet feed; restoring from the local package cache."
    else
        echo "ERROR: can't sign in to the private NuGet feed. Run 'make auth' (az login), then 'make packages'." >&2
        exit 3
    fi
fi

cd "$WORKSPACE"
dotnet restore Neptune.sln
