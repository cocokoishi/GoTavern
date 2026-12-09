#!/usr/bin/env bash
# Exercise real Go/Git behavior in a disposable, dependency-free repository.
set -euo pipefail
builder="$(cd -- "$(dirname -- "$0")" && pwd -P)/build-release-binary.sh"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd -- "$work"
mkdir -p source/cmd/gotavern
cd source
cat > cmd/gotavern/main.go <<'GO'
package main
import "fmt"
var version = "dev"
func main() { fmt.Print(version) }
GO
printf 'module example.org/gotavern-build-fixture\n\ngo 1.27.3\n' > go.mod
git init -q
git add go.mod cmd
git -c user.name=Fixture -c user.email=ci@gotavern.invalid commit -qm one
build() { GOOS=linux GOARCH=amd64 bash "$builder" v0.1.0-beta.2 "$1"; }
build "$work/before"
git tag v0.1.0-beta.2
build "$work/after"
cmp "$work/before" "$work/after"
test "$("$work/after")" = v0.1.0-beta.2
printf '// tracked change\n' >> cmd/gotavern/main.go
if build "$work/dirty" > "$work/stderr" 2>&1; then
    echo 'dirty source unexpectedly built' >&2
    exit 1
fi
test ! -e "$work/dirty"
grep -Fq 'tracked source modifications' "$work/stderr"
test "$(git tag --list)" = v0.1.0-beta.2
echo 'release binary agrees before/after tagging; dirty source refused'
