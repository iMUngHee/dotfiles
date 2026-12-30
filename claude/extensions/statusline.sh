#!/usr/bin/env bash
# Show model, context, cost and rate limits from Claude Code JSON on stdin.
# Requires jq and Bash on macOS, Linux or Windows (Git Bash).
# Install as an executable and set this in ~/.claude/settings.json
# "statusLine": {"type":"command","command":"$HOME/.claude/statusline.sh"}

RESET=$'\033[0m'  BOLD=$'\033[1m'  DIM=$'\033[2m'
CYAN=$'\033[36m'  GREEN=$'\033[32m'  YELLOW=$'\033[33m'  RED=$'\033[31m'
_BARS="||||||||||" _DOTS=".........."

# ============================================================================
# UTILITY FUNCTIONS
# ============================================================================
color_by_pct() {
    if   [ "$1" -ge 80 ]; then printf '%s' "$RED"
    elif [ "$1" -ge 50 ]; then printf '%s' "$YELLOW"
    else                        printf '%s' "$GREEN"
    fi
}

fmt_countdown() {
    local s=$(( $1 - _now ))
    [ "$s" -le 0 ] && return
    local h=$(( s / 3600 )) m=$(( (s % 3600) / 60 ))
    if [ "$h" -gt 0 ]; then printf ' %s↻%dh%dm%s' "$DIM" "$h" "$m" "$RESET"
    else                     printf ' %s↻%dm%s' "$DIM" "$m" "$RESET"
    fi
}

parse_stdin() {
    local fields
    fields=$(jq -er '
      def pct: if type == "number" then round else "" end;
      def integer: if type == "number" then floor else 0 end;
      .context_window.current_usage as $usage |
      .rate_limits.five_hour as $five |
      .rate_limits.seven_day as $week |
      [
        (.model.display_name // "Unknown" | tostring | gsub("[[:cntrl:]]"; " ")),
        (.context_window.used_percentage | numbers // ""),
        (.context_window.total_input_tokens | integer),
        (.cost.total_cost_usd | numbers // 0),
        ($usage.cache_read_input_tokens | integer),
        ($usage.cache_creation_input_tokens | integer),
        ($usage.input_tokens | integer),
        ($five.used_percentage | pct), ($five.resets_at | integer),
        ($week.used_percentage | pct), ($week.resets_at | integer)
      ] | join("\u001f")
    ') || return 1
    # A non-whitespace separator preserves empty fields. Strip CR from Windows jq.
    IFS=$'\x1f' read -r model used_pct ctx_tokens session_cost cache_read cache_create \
        input_tk fh_pct fh_reset sd_pct sd_reset <<< "${fields%$'\r'}"
    _now=$(date +%s)
}

render_model() {
    local short
    short=$(echo "$model" \
        | sed 's/^Claude //; s/^Sonnet /S/; s/^Haiku /H/; s/^Opus /O/; s/ Sonnet$/S/; s/ Haiku$/H/; s/ Opus$/O/; s/ Sonnet / S/; s/ Haiku / H/; s/ Opus / O/')
    printf '%s%s%s' "$CYAN$BOLD" "$short" "$RESET"
}

render_context() {
    if [ -z "$used_pct" ]; then
        printf '%s[ctx:--]%s' "$DIM" "$RESET"; return
    fi
    local used_int filled empty
    used_int=$(printf "%.0f" "$used_pct")
    filled=$(( used_int * 10 / 100 )); empty=$(( 10 - filled ))
    printf '%s[%s%s]%s %s%d%%%s' \
        "$(color_by_pct "$used_int")" "${_BARS:0:filled}" "${_DOTS:0:empty}" "$RESET" \
        "$DIM" "$used_int" "$RESET"
    # Absolute size too: on a 1M window the percentage stays low long after
    # the context itself has grown large.
    [ "${ctx_tokens:-0}" -gt 0 ] && printf ' %s%dk%s' "$DIM" $(( (ctx_tokens + 500) / 1000 )) "$RESET"
}

render_cost() {
    [ "${session_cost:-0}" = "0" ] && return
    printf ' %s$%.3f%s' "$DIM" "$session_cost" "$RESET"
}

render_fresh() {
    local in_u cc_u cr_u total fresh fresh_pct color
    # Cost-weighted fresh ratio. Weights from Anthropic prompt-cache pricing:
    #   input_tokens          ×1.0   (base)
    #   cache_creation_tokens ×1.25  (5m TTL write surcharge)
    #   cache_read_tokens     ×0.1   (10× cheaper)
    # Multiplied by 100 to keep integer arithmetic.
    in_u=$(( ${input_tk:-0} * 100 ))
    cc_u=$(( ${cache_create:-0} * 125 ))
    cr_u=$(( ${cache_read:-0} * 10 ))
    total=$(( in_u + cc_u + cr_u ))
    [ "$total" -eq 0 ] && return
    fresh=$(( in_u + cc_u ))
    fresh_pct=$(( fresh * 100 / total ))
    if   [ "$fresh_pct" -ge 60 ]; then color="$RED"
    elif [ "$fresh_pct" -ge 15 ]; then color="$YELLOW"
    else                                color="$GREEN"
    fi
    printf ' 🌱 %s%d%%%s' "$color" "$fresh_pct" "$RESET"
}

render_quota() {
    [ -n "$fh_pct$sd_pct" ] || return
    printf ' %s│%s' "$DIM" "$RESET"
    if [ -n "$fh_pct" ]; then
        printf ' %s5h:%d%%%s' "$(color_by_pct "$fh_pct")" "$fh_pct" "$RESET"
        fmt_countdown "$fh_reset"
    fi
    if [ -n "$sd_pct" ]; then
        [ -z "$fh_pct" ] || printf ' %s·%s' "$DIM" "$RESET"
        printf ' %s7d:%d%%%s' "$(color_by_pct "$sd_pct")" "$sd_pct" "$RESET"
        fmt_countdown "$sd_reset"
    fi
}

parse_stdin || exit 1
render_model; printf '\n'
render_context; render_cost; render_fresh; render_quota; printf '\n'
