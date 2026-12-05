import hashlib
import io

import streamlit as st
from PIL import Image, ImageOps

from studio import annotate_contacts, compose, create_session, cut_vehicle, detect_contacts, visible_bounds

st.set_page_config(page_title="CARVAMO Photo Studio", layout="wide")
st.title("CARVAMO Photo Studio AI")


@st.cache_resource
def model():
    return create_session()


file = st.file_uploader("Dodaj zdjęcie samochodu", type=["jpg","jpeg","png"])
view_label = st.radio("Ujęcie", ["Pod kątem","Profil","Na wprost","Detal"], horizontal=True)
view = {"Pod kątem":"angled","Profil":"side","Na wprost":"straight","Detal":"detail"}[view_label]
style = st.radio("Studio", ["CARVAMO","Classic White","Dark Premium"], horizontal=True)

if file:
    try:
        if file.size > 20*1024*1024:
            raise ValueError("Limit pliku: 20 MB")
        photo_id = hashlib.sha256(file.getbuffer()).hexdigest()
        with Image.open(file) as src:
            if src.width*src.height > 30_000_000:
                raise ValueError("Limit: 30 megapikseli")
            original = ImageOps.exif_transpose(src).convert("RGB")
        original.thumbnail((2400,2400))
        if view == "detail":
            st.image(original,caption="Ujęcie detalu")
            st.download_button("Pobierz oryginał",file.getvalue(),file.name,file.type or "application/octet-stream")
        else:
            if st.button("Przetwórz zdjęcie", type="primary"):
                with st.spinner("Wycinanie pojazdu…"):
                    cut = cut_vehicle(original, model())
                    bounds = visible_bounds(cut)
                    if not bounds:
                        raise ValueError("Nie wykryto pojazdu.")
                    st.session_state["studio_cut"] = (photo_id, cut.crop(bounds))
            stored = st.session_state.get("studio_cut")
            if stored and stored[0] == photo_id:
                cut = stored[1]
                contacts = detect_contacts(cut,view)
                if view != "straight" and len(contacts) < 2:
                    st.warning("Sprawdź położenie opon. Możesz poprawić je przed pobraniem zdjęcia.")
                with st.expander("Popraw położenie cienia", expanded=view != "straight" and len(contacts)<2):
                    if st.checkbox("Ustaw punkty ręcznie", key=f"manual-{photo_id}-{view}"):
                        detected = contacts if len(contacts)==2 else ((.20,.83),(.78,.97))
                        manual = []
                        st.caption("Przesuń markery do miejsc, w których opony dotykają podłoża.")
                        for index, column in enumerate(st.columns(2)):
                            with column:
                                ux,uy = detected[index]
                                pos_x = st.slider(f"Punkt {index+1} w poziomie",0,100,round(ux*100),key=f"x-{photo_id}-{view}-{index}")
                                pos_y = st.slider(f"Punkt {index+1} w pionie",0,100,round(uy*100),key=f"y-{photo_id}-{view}-{index}")
                                manual.append((pos_x/100,pos_y/100))
                        contacts = tuple(manual)
                    if contacts:
                        st.image(annotate_contacts(cut,contacts),caption="Punkty styku opon")
                result = compose(cut,style,view,contacts)
                st.image(result,caption="Wynik")
                output = io.BytesIO()
                result.save(output,format="JPEG",quality=94)
                st.download_button("Pobierz JPEG",output.getvalue(),"carvamo-studio.jpg","image/jpeg")
            else:
                st.image(original,caption="Oryginał",width=500)
    except (OSError,ValueError,RuntimeError) as exc:
        st.error(f"Nie udało się przetworzyć zdjęcia: {exc}")
