# Gated single-stain compensation in the offline workbench

The implementation in `assets/report/autocomp.js` estimates a traditional spillover matrix from explicitly designated positive and negative populations. It is not an implementation or approximation of AutoSpill. It does not perform spectral unmixing, autofluorescence removal, automatic clean-up gating, or spillover spreading matrix (SSM) estimation.

## Method and assumptions

For a single stain assigned to exact physical detector PnN `detectors[i]`, the estimator uses all supplied embedded events in each selected population, in acquisition-preprocessed, uncompensated **raw linear** space:

`S[i][j] = (median(positive_j) - median(negative_j)) / (median(positive_i) - median(negative_i))`.

Rows represent sources (one dye / primary detector per row); columns represent measured detectors in the same declared order. The physical model is `raw = true @ S`, and the existing engine applies `comp = raw @ inverse(S)`. The saved object contains **S**, not its inverse.

Positive and negative populations must have suitable, comparable background/autofluorescence and must be within the detector's linear unsaturated range. The user must designate each exact primary PnN, each source, and the positive and negative gate. A separate unstained sample is **optional** when a suitable within-control negative exists. A wholly positive tube without a credible negative requires an appropriate separate negative reference. The software does not infer that a low-intensity cluster is biologically negative.

The median of a linear combination need not equal the same combination of marginal medians. Therefore the estimator also reports observed compensated positive-minus-negative marginal medians; these are **in-sample diagnostics**, not proof of independent accuracy. The gated estimator does not promise exact flattening for arbitrary noisy multivariate distributions or validity on experimental specimens.

## Engineering safeguards

The defaults `minEvents=100`, `minSeparation=3`, and `maxCondition=1e6` are explicit engineering safeguards, not experimentally calibrated universal thresholds or claims from the primary literature. Counts and minimum separation are editable in the UI; numerical conditioning is a fixed UI safeguard and configurable through the pure API. Separation is `(median_positive - median_negative) / max((P84-P16)/2 in either primary-channel population)`. A positive difference with zero observed spread is reported as a constant population (separation `null`), not infinite confidence.

The estimator blocks absent/duplicate rows, unknown primary detectors, overlapping positive and negative event identities within one source, absent credibility/background/linearity confirmation, insufficient counts, nonpositive or numerically unresolved primary differences, weak separation, nonfinite values, singular/ill-conditioned matrices, and known acquisition incompatibilities. Negative coefficients are preserved as estimated and explicitly flagged for review; they are never silently clipped. Missing controls are never filled with identity rows. Acquisition metadata is compared when available (instrument identity and per-detector voltage, gain, amplification, range); absent metadata is reported and requires confirmation against acquisition records. No statistical rule can establish that two populations have matched autofluorescence or that a control is biologically appropriate.

## Review, provenance, and race safety

Calculation produces a review result only. A review acknowledgement and separate action send the candidate to a custom-matrix draft. Applying that draft requires an explicit Apply action, validation of every target physical source, and the existing acknowledgement to recheck existing gates. Gate geometry is preserved.

The saved matrix includes method, raw-space semantics, detector order, parameters and their engineering status, source identifiers/fingerprints/representation metadata returned by the worker, gate identifiers, counts, per-row confirmations, selected control-group plan/member signatures, acquisition comparison, and calculation time. Full embedded-event indices remain with the worker read response and are used to reject overlapping populations; they are not added to the saved plan. The control plan and raw source signatures identify which existing gate definitions selected the populations. Changing the group/plan/member/source/draft or closing the dialog invalidates pending work. Generated candidates are rechecked against control context at Apply time.

Current/candidate distribution previews request the same physical source twice with private plan snapshots, the same transforms and exact PnN axes, and root population. They use one shared intersection of finite event indices and one shared union range on each axis, without independent sampling. They never alter the host state. These are event distribution previews, not a claim that downstream gates remain valid; gate impact requires separate review after applying.

## Primary literature consulted

1. Roca CP, Burton OT, Gergelits V, et al. **AutoSpill is a principled framework that simplifies the analysis of multichromatic flow cytometry data.** *Nature Communications* 12, 2890 (2021). DOI: [10.1038/s41467-021-23126-8](https://doi.org/10.1038/s41467-021-23126-8). The published article was read directly on 2026-11-13. The section “Robust linear regression effectively estimates spillover coefficients” explicitly describes the traditional slope between the median values of positive and negative populations, shows why linear rather than biexponential space is required, and warns that poorly separated populations can lead to a false split within a negative cluster. Its robust regression plus iterative refinement algorithm is distinct from the implementation here. No specific engineering count, separation, or condition-number cutoff above is attributed to this paper.
2. Bagwell CB, Adams EG. **Fluorescence spectral overlap compensation for any number of flow cytometry parameters.** *Annals of the New York Academy of Sciences* 677:167–184 (1993). DOI: [10.1111/j.1749-6632.1993.tb38775.x](https://doi.org/10.1111/j.1749-6632.1993.tb38775.x). Historical reference identified and cited by Roca et al.; its full text was not directly retrieved in this implementation task. It is not used here to assert numerical acceptance thresholds.

Research was limited to two serial searches and one direct retrieval of the published Roca article. Earlier project research was treated as leads; its proposed negative clipping, identity-fill fallback, “AutoSpill-like” labeling, universal thresholds, and automatic application were not adopted.

## Verification

`tests/check_html_autocomp.cjs` uses nonsymmetric known-truth S matrices, independent mixed events through the existing engine, retained negative coefficients, incomplete/weak/overlapping/singular/incompatible controls, heatmap WCAG text contrast, paired event/range identity, and deterministic late-result races. `tests/test_html_autocomp.py` independently recalculates medians, inverse application, and infinity-norm condition number with NumPy. Synthetic correctness is a software test, not validation of a particular instrument or experimental compensation control.
