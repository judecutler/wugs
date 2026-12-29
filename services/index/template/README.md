# A wugs package index

This repository lists packages for [wugs](https://github.com/judecutler/wugs). It holds one small file per version of a package. The file says where the package lives, at which commit, and the SHA-256 of every file. The packages stay in their authors' repositories.

## Read it from wugs

In wugs, open the **Packages** panel. Under **Indexes**, paste this repository's Pages address and press **Add index**.

## List a package

1. In wugs, open the **Kits** panel, fill in **Share it**, press **Prepare to publish…** and follow `STEPS.md`.
2. Copy the file from the `index` folder it made to the same place here, such as `packages/kit/tone-work/1.0.0.json`.
3. In that file, put the commit of your release tag in `commit`. If you are not sure which commit it is, open the pull request anyway: the check prints it.
4. Open a pull request.

A listed version never changes. To change a package, publish a new version. To take one off, delete its file. Copies people already installed stay on their computers.
