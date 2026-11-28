"""Convert GeoTIFF files to Cloud Optimized GeoTIFF (COG) with overviews.
Install : pip install rasterio
Usage   : edit the two lines below, then run:  python make_cog.py
Sub-folders are kept (AGB_RF/..., proj_ssp245/...). Pixel values are not changed."""
import os
import sys

# ====== EDIT THESE TWO LINES ======
INPUT_FOLDER = r"C:\Users\admin\Documents\ProjetWeb\COUCHEPROJET"   # folder with the original .tif files
OUTPUT_FOLDER = r"C:\Users\admin\Documents\ProjetWeb\convertis"    # new folder (must be different)
# ==================================

try:
    import rasterio
    from rasterio.shutil import copy
except ImportError:
    sys.exit("rasterio is not installed. Run:  pip install rasterio")

src_dir, out_dir = INPUT_FOLDER, OUTPUT_FOLDER
if not os.path.isdir(src_dir):
    sys.exit("Input folder not found: " + src_dir)
if os.path.abspath(src_dir) == os.path.abspath(out_dir):
    sys.exit("Output folder must be different from the input folder.")

done = failed = 0
for root, _, files in os.walk(src_dir):
    for name in sorted(files):
        if not name.lower().endswith((".tif", ".tiff")):
            continue
        src = os.path.join(root, name)
        rel = os.path.relpath(src, src_dir)
        dst = os.path.join(out_dir, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        try:
            copy(src, dst, driver="COG", compress="DEFLATE", predictor="YES",
                 blocksize=256, overview_resampling="nearest")
        except Exception as e:
            failed += 1
            print("FAILED  " + rel + " : " + str(e))
            continue
        done += 1
        mb = os.path.getsize(dst) / 1e6
        print("OK      %s -> %.1f MB%s" % (rel, mb, "   (> 25 MB: too big for GitHub web upload)" if mb > 25 else ""))
print("%d converted, %d failed" % (done, failed))