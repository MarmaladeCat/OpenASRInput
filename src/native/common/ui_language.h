#pragma once

#include <cstdlib>
#include <string_view>

namespace openasrinput {
// Follow the desktop's message language without changing the host IME's locale.
inline bool chineseUI() {
    static const bool chinese = [] {
        for (const char *name : {"LANGUAGE", "LC_ALL", "LC_MESSAGES", "LANG"}) {
            if (const char *value = std::getenv(name); value && *value)
                return std::string_view(value).substr(0, 2) == "zh";
        }
        return false;
    }();
    return chinese;
}
} // namespace openasrinput
