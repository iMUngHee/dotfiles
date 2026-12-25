package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// The name is a string literal or a constant of the same file.
var registeredCommand = regexp.MustCompile(`command\.register\(\{\s*name:\s*(?:['"]([^'"]+)['"]|(\w+))`)

// Claude Code refuses a mod's $.command.register when a skill already holds the
// name, and the throw skips the rest of the mod's session.start hook. The mod's
// own engine tests load no skills, so they cannot see the clash.
func TestSkillNamesLeaveModCommandsFree(t *testing.T) {
	top, err := exec.Command("git", "rev-parse", "--show-toplevel").Output()
	if err != nil {
		t.Skipf("not inside a git work tree: %v", err)
	}
	root := strings.TrimSpace(string(top))
	sources, err := filepath.Glob(filepath.Join(root, "claude", "mods", "*", "hooks", "register.tsx"))
	if err != nil || len(sources) == 0 {
		t.Fatalf("found no claude/mods/*/hooks/register.tsx (err: %v)", err)
	}
	for _, source := range sources {
		content, err := os.ReadFile(source)
		if err != nil {
			t.Fatal(err)
		}
		mod := filepath.Base(filepath.Dir(filepath.Dir(source)))
		matches := registeredCommand.FindAllStringSubmatch(string(content), -1)
		if len(matches) == 0 {
			t.Errorf("%s: found no registered command; the pattern here is probably out of date", mod)
		}
		for _, match := range matches {
			command := match[1]
			if command == "" {
				constant := regexp.MustCompile(`const ` + match[2] + `\s*=\s*['"]([^'"]+)['"]`).FindStringSubmatch(string(content))
				if constant == nil {
					t.Errorf("%s: cannot read the command name %s", mod, match[2])
					continue
				}
				command = constant[1]
			}
			for _, tier := range []string{"ai", "claude"} {
				if _, err := os.Stat(filepath.Join(root, tier, "skills", command)); err == nil {
					t.Errorf("%s/skills/%s takes /%s from the %s mod; rename the skill", tier, command, command, mod)
				}
			}
		}
	}
}
