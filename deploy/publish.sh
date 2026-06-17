#!/usr/bin/env bash
# Publish the Sealed-Bid Commitment Auction package to Sui testnet and capture
# the package id + shared BidRegistry id into deploy/config.json.
#
# Prereqs: `sui` CLI on testnet env, active address funded (`sui client faucet`).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MOVE_DIR="$HERE/../move"
CONFIG="$HERE/config.json"
GAS_BUDGET="${GAS_BUDGET:-200000000}"

echo "==> Building"
sui move build --path "$MOVE_DIR"

echo "==> Publishing to testnet"
OUT="$(sui client publish --path "$MOVE_DIR" --gas-budget "$GAS_BUDGET" --json)"

PKG="$(echo "$OUT" | jq -r '.objectChanges[] | select(.type=="published") | .packageId')"
REGISTRY="$(echo "$OUT" | jq -r '.objectChanges[]
  | select(.type=="created")
  | select(.objectType | test("registry::BidRegistry$"))
  | .objectId')"

echo "package id : $PKG"
echo "registry id: $REGISTRY"

cat > "$CONFIG" <<JSON
{
  "network": "testnet",
  "packageId": "$PKG",
  "registryId": "$REGISTRY",
  "endpoints": {
    "fullnodeGrpc": "https://fullnode.testnet.sui.io:443",
    "graphql": "https://graphql.testnet.sui.io/graphql",
    "faucet": "https://faucet.testnet.sui.io/v2/gas"
  },
  "seal": {
    "committeeObjectId": "0xb012378c9f3799fb5b1a7083da74a4069e3c3f1c93de0b27212a5799ce1e1e98",
    "aggregatorUrl": "https://seal-aggregator-testnet.mystenlabs.com",
    "sdkThreshold": 1,
    "demType": "HMAC-CTR",
    "sealPackageId": "TODO-confirm-testnet-bf_hmac_encryption-package-id"
  },
  "coins": {
    "SUI": "0x2::sui::SUI",
    "WAL": "TODO-confirm-testnet-WAL-coin-type"
  }
}
JSON

echo "==> Wrote $CONFIG"
