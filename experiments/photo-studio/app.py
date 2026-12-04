import io
import streamlit as st
from PIL import Image, ImageOps, ImageFilter, ImageDraw
from rembg import remove, new_session

st.set_page_config(page_title="CARVAMO Photo Studio", layout="wide")
st.title("CARVAMO Photo Studio AI")
st.caption("Prototyp lokalny — bez publikacji ofert")
@st.cache_resource
def model():
    return new_session("u2net")

def studio(size, dark):
    w,h=size
    im=Image.new("RGB",size)
    draw=ImageDraw.Draw(im)
    for y in range(h):
        t=y/max(h-1,1)
        v=int((45+40*t) if dark else (250-45*t))
        draw.line((0,y,w,y),fill=(v,v,v))
    return im.convert("RGBA")

def compose(cut, dark):
    w,h=1600,1200
    bounds=cut.getbbox()
    if not bounds:
        raise ValueError("Nie wykryto obiektu.")
    cut=cut.crop(bounds)
    cut.thumbnail((1400,850),Image.Resampling.LANCZOS)
    x=(w-cut.width)//2
    y=980-cut.height
    bg=studio((w,h),dark)
    shadow=Image.new("RGBA",(w,h))
    ImageDraw.Draw(shadow).ellipse((x+cut.width*.08,940,x+cut.width*.92,1010),fill=(0,0,0,110))
    bg.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(24)))
    bg.alpha_composite(cut,(x,y))
    return bg.convert("RGB")

file=st.file_uploader("Dodaj zdjęcie samochodu",type=["jpg","jpeg","png"])
style=st.radio("Studio",["Classic White","Dark Premium"],horizontal=True)
if file:
    try:
        if file.size>20*1024*1024:
            raise ValueError("Limit pliku: 20 MB")
        with Image.open(file) as src:
            if src.width*src.height>30_000_000:
                raise ValueError("Limit: 30 megapikseli")
            original=ImageOps.exif_transpose(src).convert("RGB")
        original.thumbnail((2400,2400))
        st.image(original,caption="Oryginał",width=500)
        if st.button("Przetwórz zdjęcie"):
            with st.spinner("Segmentacja AI…"):
                cut=remove(original,session=model()).convert("RGBA")
                result=compose(cut,style=="Dark Premium")
                buf=io.BytesIO()
                result.save(buf,format="JPEG",quality=94)
                st.session_state["result"]=buf.getvalue()
                st.session_state["source"]=(file.name,file.size,style)
        if st.session_state.get("source")== (file.name,file.size,style):
            st.image(st.session_state["result"],caption="Wynik — sprawdź krawędzie pojazdu")
            st.download_button("Pobierz JPEG",st.session_state["result"],"carvamo-studio.jpg","image/jpeg")
    except Exception as exc:
        st.error(f"Nie udało się przetworzyć zdjęcia: {exc}")
