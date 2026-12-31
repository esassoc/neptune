# Source this (don't run it) to sign NuGet in to the private sitkatech Azure Artifacts feed with
# your `az login`. NuGet.Config lists that feed for one package, Schemoto.For.STJ (NPT-1147), which
# Neptune.EFModels references. Without credentials a restore that has to download it retries a 401
# for several minutes before failing.
#
# No secret is stored: Azure DevOps accepts an Entra ID token for its own resource as the feed
# password, so this asks az for one and hands it to NuGet through its built-in per-source variable
# NuGetPackageSourceCredentials_<source key>. The token lives only in the environment of the
# sourcing process and expires in about an hour. Only a first restore (or a Schemoto version
# change) needs the feed; later builds use the local package cache.
#
# Returns 0 and exports the variable when az is signed in; returns 1 (and exports nothing) when it
# isn't, so callers can decide whether that's fatal. The token is never echoed.

# Azure DevOps' well-known Entra ID resource (application) ID. Not a secret.
NEPTUNE_AZURE_DEVOPS_RESOURCE="499b84ac-1321-427f-aa17-267ca6975798"

neptune_nuget_feed_auth() {
    command -v az >/dev/null 2>&1 || return 1
    local tenant_args=() token
    if [ -n "${AZURE_TENANT_ID:-}" ]; then
        tenant_args=(--tenant "$AZURE_TENANT_ID")
    fi
    token="$(az account get-access-token --resource "$NEPTUNE_AZURE_DEVOPS_RESOURCE" "${tenant_args[@]}" \
        --query accessToken -o tsv 2>/dev/null)" || return 1
    [ -n "$token" ] || return 1
    export NuGetPackageSourceCredentials_sitkatech="Username=az;Password=$token"
}
