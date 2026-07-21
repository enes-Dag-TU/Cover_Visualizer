#!/usr/bin/env python3
"""
Build EO_Visualizer.exe with PyInstaller (bundles all web assets into one file).

Run:   py build_exe.py
Output: dist/EO_Visualizer.exe   (double-click it to launch the app)

Requires PyInstaller:  py -m pip install pyinstaller
"""
import os
import sys
import subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
SEP = ";" if os.name == "nt" else ":"   # PyInstaller --add-data separator


def add_data(src, dest):
    return ["--add-data", "%s%s%s" % (os.path.join(HERE, src), SEP, dest)]


def main():
    cmd = [
        sys.executable, "-m", "PyInstaller",
        "--onefile",
        "--name", "EO_Visualizer",
        "--console",
        "--clean",
        "--noconfirm",
    ]
    cmd += add_data("index.html", ".")
    cmd += add_data("js", "js")
    cmd += add_data("sample_data.json", ".")
    if os.path.isfile(os.path.join(HERE, "test.json")):
        cmd += add_data("test.json", ".")
    cmd += [os.path.join(HERE, "app.py")]

    print("Running:\n  " + " ".join(cmd) + "\n")
    subprocess.check_call(cmd, cwd=HERE)
    print("\nDone. Executable: " + os.path.join(HERE, "dist", "EO_Visualizer.exe"))


if __name__ == "__main__":
    main()
