"""Inspect color/coverage parity for each survey and cross-strategy clipping."""
from pathlib import Path
import argparse,json,hashlib
from PIL import Image
from compare_three import compare

def main():
    p=argparse.ArgumentParser()
    p.add_argument("root",type=Path)
    p.add_argument("--godot-reference",type=Path)
    args=p.parse_args()
    root=args.root
    receipt=json.loads((root/"survey.json").read_bytes())
    by={(r["depthStrategy"], r["batching"]):r for r in receipt["results"] if not r.get("unsupported")}
    for r in by.values():
        for name,digest in r["captures"].items():
            assert hashlib.sha256((root/name).read_bytes()).hexdigest()==digest
    results={}
    for strategy,mode in by:
        if mode!="individual":continue
        comparisons=[]
        cross=[]
        for t in [0,2500,5000,7500,10000]:
            name=f"t{t:05d}.png"
            with Image.open(root/f"{strategy}-individual-{name}") as ia:
                a=ia.convert("RGB")
            with Image.open(root/f"baseline-individual-{name}") as ib:
                b=ib.convert("RGB")
            cross.append({"t":t,**compare(b,a)})
            for batch in ("global","tiled"):
                if (strategy,batch) not in by:continue
                with Image.open(root/f"{strategy}-{batch}-{name}") as ib:
                    b=ib.convert("RGB")
                comparisons.append({"t":t,"batch":batch,**compare(a,b)})
        results[strategy]={"comparisons":comparisons,"baselineIndividualVsCandidateIndividual":cross,
                           "passed":all(x["passed"] for x in comparisons),
                           "maxColorFraction":max(x["changedColorFraction"] for x in comparisons),
                           "minCoverageIoU":min(x["foregroundIoU"] for x in comparisons),
                           "minCoverageVsBaseline":min(x["foregroundIoU"] for x in cross)}
    receipt["parity"]=results
    if args.godot_reference:
        diagnostic={}
        for strategy in results:
            rows=[]
            for t in [0,2500,5000,7500,10000]:
                with Image.open(args.godot_reference/f"t{t:04d}.png") as a, Image.open(root/f"{strategy}-individual-t{t:05d}.png") as b:
                    rows.append({"t":t,**compare(a.convert("RGB"),b.convert("RGB"))})
            diagnostic[strategy]=rows
        receipt["godotDiagnostic"]=diagnostic
    (root/"parity-survey.json").write_text(json.dumps(receipt,indent=2)+"\n",encoding="utf-8")
    for strategy,r in results.items():
        print(strategy, "PASS",r["passed"],"maxDiff",r["maxColorFraction"],"minIoU",r["minCoverageIoU"],"minBaselineIoU",r["minCoverageVsBaseline"])
        print([(x['t'],x['batch'],round(x['changedColorFraction']*100,4)) for x in r['comparisons']])
if __name__=="__main__":main()
