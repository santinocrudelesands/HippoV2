"""Check inline local links and image paths in reader-facing Markdown on Linux."""
from pathlib import Path
import re
import sys
from urllib.parse import unquote, urlsplit

errors = []
for name in sys.argv[1:]:
    doc = Path(name)
    fenced = False
    for number, line in enumerate(doc.read_text().splitlines(), 1):
        if line.lstrip().startswith("```"):
            fenced = not fenced
            continue
        if fenced:
            continue
        targets = re.findall(r"\]\(([^ )]+)(?: [^)]*)?\)", line)
        targets += re.findall(r'<img\b[^>]*?src="([^"]+)"', line)
        for target in targets:
            parsed = urlsplit(target.strip("<>"))
            if parsed.scheme or parsed.netloc or not parsed.path:
                continue
            path = Path(unquote(parsed.path))
            if path.is_absolute() or not (doc.parent / path).exists():
                errors.append(f"{doc}:{number}: {target}")
if errors:
    sys.exit("Missing or absolute local links:\n" + "\n".join(errors))
