"""Refresh the optional Set 19 Chinese labels from the matching Riot Data Dragon patch."""
import json
from pathlib import Path
from urllib.request import urlopen

SET = Path(__file__).resolve().parent / "web/traits/sets/19"


def labels(version, kind):
    url = f"https://ddragon.leagueoflegends.com/cdn/{version}/data/zh_CN/tft-{kind}.json"
    with urlopen(url, timeout=30) as response:
        return json.load(response)["data"]


def build():
    data = json.loads((SET / "data.json").read_text())
    version = data["gameBuild"].split("+")[0]
    champions, traits = labels(version, "champion"), labels(version, "trait")
    names = {
        "gameBuild": version,
        "champions": {c["key"]: champions[c["key"]]["name"] for c in data["champions"]},
        "traits": {k: traits[Path(t["icon"]).stem]["name"] for k, t in data["traits"].items()},
    }
    (SET / "zh_CN.json").write_text(json.dumps(names, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    build()
