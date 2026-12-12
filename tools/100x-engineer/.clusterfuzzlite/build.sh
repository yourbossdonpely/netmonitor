#!/bin/bash -eu
# Builds the fuzz targets in fuzz/ for ClusterFuzzLite, which runs them with Jazzer.js. Runs inside the image of .clusterfuzzlite/Dockerfile,
# on a copy of the repository, so nothing here changes the repository.
cd "$SRC/100x-engineer-skill"

# Jazzer.js writes a counter in front of the first line of every file it loads, so a first line that starts with #! becomes a syntax error.
# scripts/*.mjs start with one. This copy loses that line and nothing else.
sed -i '1{/^#!/d;}' scripts/*.mjs

# The only dependency of the fuzz build is Jazzer.js, installed from the lock file, which pins every package by hash. None of the locked packages has an
# install script (Jazzer.js ships its native part prebuilt), so none is run.
(cd .clusterfuzzlite && npm ci --ignore-scripts)

# What a fuzzer runs from: the files the Dockerfile copied in, and Jazzer.js next to them.
program="$OUT/100x-engineer-skill"
mkdir -p "$program"
cp -R . "$program"

# Seed inputs. The targets that read a SKILL.md start from the real ones. The others start from the small files in fuzz/seeds/<target>/.
skills="$(mktemp -d)"
for skill in skills/*/SKILL.md; do cp "$skill" "$skills/$(basename "$(dirname "$skill")")"; done

for target in fuzz/fuzz_*.js; do
  name="$(basename "$target" .js)"
  # The word LLVMFuzzerTestOneInput is how the build check knows this script is a fuzz target.
  cat > "$OUT/$name" <<WRAPPER
#!/bin/bash
# LLVMFuzzerTestOneInput
program="\$(dirname "\$0")/100x-engineer-skill"
exec node "\$program/.clusterfuzzlite/node_modules/@jazzer.js/core/dist/cli.js" "\$program/$target" --sync \${JAZZERJS_EXTRA_ARGS:-} -- "\$@"
WRAPPER
  chmod +x "$OUT/$name"
  case "$name" in
    fuzz_skill_frontmatter | fuzz_skill_lint) (cd "$skills" && zip -q "$OUT/${name}_seed_corpus.zip" ./*) ;;
    *) if [[ -d "fuzz/seeds/$name" ]]; then (cd "fuzz/seeds/$name" && zip -q "$OUT/${name}_seed_corpus.zip" ./*); fi ;;
  esac
done
