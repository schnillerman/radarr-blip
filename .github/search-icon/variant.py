# Declares the active theme with the standard CSS color-scheme property.
import sys

def sub(path, old, new):
    text = open(path).read()
    assert text.count(old) == 1, (path, old)
    open(path, 'w').write(text.replace(old, new))

sub('frontend/src/App/ApplyTheme.tsx',
    '    Object.entries(themes[theme]).forEach',
    "    document.documentElement.style.colorScheme = theme;\n    Object.entries(themes[theme]).forEach")
if sys.argv[1] == 'early':
    # before the application renders, from the system preference
    sub('frontend/src/index.ejs', '  <body>\n',
        "  <body>\n    <script>\n      if (window.matchMedia('(prefers-color-scheme: dark)').matches) {\n"
        "        document.documentElement.style.colorScheme = 'dark';\n      }\n    </script>\n")
