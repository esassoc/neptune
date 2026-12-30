#!/usr/bin/env bash
# Restores the solution's NuGet packages, signing in to the private sitkatech feed first (see
# nuget-feed-auth.sh). Stops with a message instead of restoring when az isn't signed in, because
# an unauthenticated restore retries the feed for several minutes before it fails.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKSPACE="$(cd "$SCRIPT_DIR/.." && pwd)"

# shellcheck source=nuget-feed-auth.sh
. "$SCRIPT_DIR/nuget-feed-auth.sh"
if ! neptune_nuget_feed_auth; then
    echo "ERROR: can't sign in to the private NuGet feed. Run 'make auth' (az login), then 'make packages'." >&2
    exit 1
fi

cd "$WORKSPACE"
dotnet restore Neptune.sln
