import os
import re
import json
import time
import requests
from tqdm import tqdm

USER_AGENT = "E621-Json-Downloader-Updater/2.2 (local script)"


def ask_question(question):
    while True:
        answer = input(question).strip().lower()
        if answer in ['y', 'n']:
            return answer == 'y'
        print("Invalid input. Please enter 'y' or 'n'.")


def clean_path_input(prompt):
    return input(prompt).strip().strip('"').strip("'")


def parse_csv_input(prompt, lowercase=True, spaces_to_underscores=False):
    raw = input(prompt).strip()
    if not raw:
        return []
    items = []
    for item in raw.split(','):
        val = item.strip()
        if not val:
            continue
        if lowercase:
            val = val.lower()
        if spaces_to_underscores:
            val = val.replace(' ', '_')
        items.append(val)
    return items


def get_user_input():
    json_path = clean_path_input("Enter the path to the directory containing JSON files: ")
    include_subdirs = ask_question("Include subdirectories? (y/n): ")

    update_jsons = ask_question("Check & update JSON files if tags changed on the server? (y/n): ")
    process_media = ask_question("Download media files and generate .txt tag files? (y/n): ")

    default_site = "e621.net"
    if update_jsons or process_media:
        site_input = input("Default site if not detectable from filename/JSON (e621.net / floofgens.net / blep.art) [e621.net]: ").strip().lower()
        if site_input:
            default_site = site_input.replace("https://", "").replace("http://", "").strip("/")

    output_path = ""
    folder_name = ""
    tags = []
    ratings = []
    add_ratings_to_txt = False
    categories_to_ignore = []
    artist_prefix = ""
    format_tags = False
    escape_brackets = False
    skip_existing_files = True

    if process_media:
        output_path = clean_path_input("Enter the path to the directory for downloaded/created files: ")
        folder_name = clean_path_input("Enter the name of the folder for downloaded/created files: ")

        if ask_question("Search for specific tags? (y/n): "):
            tags = parse_csv_input("Enter tags to search for (comma-separated): ", lowercase=True, spaces_to_underscores=True)

        if ask_question("Filter by ratings? (y/n): "):
            ratings = parse_csv_input("Enter ratings to filter by (comma-separated, 's' safe, 'e' explicit, 'q' questionable): ", lowercase=True)

        add_ratings_to_txt = ask_question("Add ratings to txt files? (y/n): ")

        if ask_question("Ignore certain tag categories? (y/n): "):
            categories_to_ignore = parse_csv_input(
                "Enter categories to ignore (comma-separated, e.g. 'general,artist,contributor,copyright,character,species,meta,lore,invalid'): ",
                lowercase=True
            )

        if "artist" not in categories_to_ignore:
            if ask_question('Add a prefix before artist tags (default is "by")? (y/n): '):
                custom_prefix = input('Enter artist prefix (leave empty for "by"): ').strip()
                artist_prefix = custom_prefix if custom_prefix else "by"

        format_tags = ask_question("Format tags (replace underscores with spaces)? (y/n): ")
        if format_tags:
            escape_brackets = ask_question("Escape brackets like \\(species\\) in txt files? (y/n): ")
        skip_existing_files = ask_question("Skip already existing files in the target directory? (y/n): ")

    return {
        "json_path": json_path,
        "include_subdirs": include_subdirs,
        "update_jsons": update_jsons,
        "default_site": default_site,
        "process_media": process_media,
        "output_path": output_path,
        "folder_name": folder_name,
        "tags": tags,
        "ratings": ratings,
        "add_ratings_to_txt": add_ratings_to_txt,
        "categories_to_ignore": categories_to_ignore,
        "artist_prefix": artist_prefix,
        "format_tags": format_tags,
        "escape_brackets": escape_brackets,
        "skip_existing_files": skip_existing_files,
    }


def get_json_files(path, include_subdirs):
    json_files = []
    for root, dirs, files in os.walk(path):
        for file in sorted(files):
            if file.lower().endswith(".json"):
                json_files.append(os.path.join(root, file))
        if not include_subdirs:
            break
    return json_files


def parse_json_file(file_path):
    with open(file_path, 'r', encoding='utf-8') as f:
        return json.load(f)


def unwrap_post(data):
    """Support both API v2 (root object) and legacy API v1 ('post' wrapper)."""
    if isinstance(data, dict) and isinstance(data.get("post"), dict):
        return data["post"]
    return data


def extract_file_info(post):
    """Extract (url, ext) across API v2 ('files') and legacy API v1 ('file')."""
    if "files" in post and isinstance(post["files"], dict):
        files = post["files"]
        original = files.get("original") or {}
        video_orig = (files.get("video") or {}).get("original") or {}
        url = original.get("url") or video_orig.get("url")
        ext = (files.get("meta") or {}).get("ext")

        if not url:
            video = files.get("video") or {}
            variants = video.get("variants") or {}
            samples = video.get("samples") or {}
            sample = files.get("sample") or {}
            url = (
                (variants.get("mp4") or {}).get("url")
                or (samples.get("720p") or {}).get("url")
                or (samples.get("480p") or {}).get("url")
                or sample.get("jpg")
                or sample.get("webp")
            )
            if url:
                ext = None  # Infer from fallback URL

        if url and not ext and "." in url:
            ext = url.rsplit(".", 1)[-1].split("?")[0].split("#")[0]
        return url, ext or "dat"

    if "file" in post and isinstance(post["file"], dict):
        file_obj = post["file"]
        url = file_obj.get("url")
        ext = file_obj.get("ext")
        if not url:
            sample = post.get("sample") or {}
            if sample.get("has") and sample.get("url"):
                url = sample["url"]
                ext = None
        if url and not ext and "." in url:
            ext = url.rsplit(".", 1)[-1].split("?")[0].split("#")[0]
        return url, ext or "dat"

    return None, None


def detect_site_for_post(json_file, post, default_site):
    filename = os.path.basename(json_file).lower()
    if filename.startswith(("floofgens_", "e6ai_")):
        return "floofgens.net"
    if filename.startswith("e621_"):
        return "e621.net"
    if filename.startswith(("blep_", "blepart_")):
        return "blep.art"

    candidate_urls = []
    file_url, _ = extract_file_info(post)
    if file_url:
        candidate_urls.append(file_url)

    if isinstance(post.get("files"), dict):
        files = post["files"]
        for section in ("preview", "sample"):
            obj = files.get(section) or {}
            if isinstance(obj, dict):
                candidate_urls.extend(v for v in (obj.get("jpg"), obj.get("webp"), obj.get("url")) if v)

    for section in ("preview", "sample"):
        obj = post.get(section) or {}
        if isinstance(obj, dict) and obj.get("url"):
            candidate_urls.append(obj["url"])

    for url in candidate_urls:
        lower_url = url.lower()
        if "floofgens.net" in lower_url or "e6ai.net" in lower_url:
            return "floofgens.net"
        if "e621.net" in lower_url:
            return "e621.net"
        if "blep.art" in lower_url:
            return "blep.art"

    return default_site


def site_to_prefix(site):
    lower_site = (site or "").lower()
    if "e621" in lower_site:
        return "e621"
    if "floofgens" in lower_site:
        return "floofgens"
    if "blep" in lower_site:
        return "blep"
    return lower_site.split(".")[0] or "unknown"


def extract_post_id(json_file, post):
    post_id = post.get("id")
    if post_id:
        return str(post_id)
    match = re.search(r"(\d+)(?=\.json$)", os.path.basename(json_file))
    return match.group(1) if match else None


def flatten_tags(tags_data):
    if isinstance(tags_data, list):
        return set(tags_data)
    if isinstance(tags_data, dict):
        return {tag for sublist in tags_data.values() if isinstance(sublist, list) for tag in sublist}
    return set()


def normalize_tags_dict(tags_data):
    if not isinstance(tags_data, dict):
        return None
    return {
        cat: sorted(vals)
        for cat, vals in tags_data.items()
        if isinstance(vals, list) and vals
    }


def tags_have_changed(local_tags, remote_tags):
    local_dict = normalize_tags_dict(local_tags)
    remote_dict = normalize_tags_dict(remote_tags)
    if local_dict is not None and remote_dict is not None:
        return local_dict != remote_dict
    return flatten_tags(local_tags) != flatten_tags(remote_tags)


def fetch_remote_json(session, site, post_id):
    api_url = f"https://{site}/posts/{post_id}.json?mode=extended"
    for attempt in range(2):
        response = session.get(api_url, headers={"Accept": "application/json"}, timeout=20)
        if response.status_code == 200:
            return response.json()
        if response.status_code == 429 and attempt == 0:
            time.sleep(5)
            continue
        response.raise_for_status()
    return None


def matches_criteria(post, tags, ratings):
    if tags:
        post_tags = flatten_tags(post.get("tags"))
        if not all(tag in post_tags for tag in tags):
            return False
    if ratings:
        if post.get("rating") not in ratings:
            return False
    return True


def format_tag(tag, should_format=True, escape_brackets=False):
    if should_format:
        tag = tag.replace('_', ' ')
        if escape_brackets:
            tag = tag.replace('(', '\\(').replace(')', '\\)')
    return tag


def save_image(session, url, output_path, filename):
    for attempt in range(2):
        response = session.get(url, stream=True, timeout=60)
        if response.status_code == 200:
            target = os.path.join(output_path, filename)
            with open(target, 'wb') as f:
                for chunk in response.iter_content(chunk_size=8192):
                    if chunk:
                        f.write(chunk)
            return True
        if response.status_code == 429 and attempt == 0:
            time.sleep(5)
            continue
        response.raise_for_status()
    return False


def save_tags(tags, output_path, filename, rating, add_ratings_to_txt, should_format, escape_brackets, categories_to_ignore, artist_prefix):
    tag_list = []

    if isinstance(tags, dict):
        if "artist" not in categories_to_ignore:
            artists = tags.get("artist") or []
            if artists:
                formatted_artists = [format_tag(a, should_format, escape_brackets) for a in artists]
                artists_str = ', '.join(formatted_artists)
                if artist_prefix:
                    tag_list.append(f"{artist_prefix} {artists_str}")
                else:
                    tag_list.append(artists_str)

        category_order = ["general", "species", "character", "copyright", "contributor", "meta", "lore", "invalid"]
        seen = {"artist"}

        for category in category_order:
            seen.add(category)
            if category in categories_to_ignore:
                continue
            for tag in tags.get(category) or []:
                tag_list.append(format_tag(tag, should_format, escape_brackets))

        for category, tag_list_in_category in tags.items():
            if category in seen or category in categories_to_ignore or not isinstance(tag_list_in_category, list):
                continue
            for tag in tag_list_in_category:
                tag_list.append(format_tag(tag, should_format, escape_brackets))

    elif isinstance(tags, list):
        for tag in tags:
            tag_list.append(format_tag(tag, should_format, escape_brackets))

    if add_ratings_to_txt and rating:
        full_rating = {"s": "rating safe", "e": "rating explicit", "q": "rating questionable"}.get(rating, rating)
        tag_list.append(full_rating)

    with open(os.path.join(output_path, filename), 'w', encoding='utf-8') as f:
        f.write(', '.join(tag_list))


def main():
    cfg = get_user_input()

    if not cfg["update_jsons"] and not cfg["process_media"]:
        print("Neither JSON updating nor media processing was selected. Exiting.")
        return

    json_files = get_json_files(cfg["json_path"], cfg["include_subdirs"])
    if not json_files:
        print("No JSON files found in the specified directory.")
        return

    output_dir = ""
    if cfg["process_media"]:
        output_dir = os.path.join(cfg["output_path"], cfg["folder_name"])
        os.makedirs(output_dir, exist_ok=True)

    session = requests.Session()
    session.headers.update({"User-Agent": USER_AGENT})

    stats = {
        "json_updated": 0,
        "json_unchanged": 0,
        "json_failed": 0,
        "images_downloaded": 0,
        "images_failed": 0,
        "txt_written": 0,
        "skipped": 0,
    }

    for json_file in tqdm(json_files, desc="Processing files", unit="file"):
        try:
            data = parse_json_file(json_file)
            post = unwrap_post(data)
        except Exception as e:
            tqdm.write(f"[Error] Failed to read {json_file}: {e}")
            stats["json_failed"] += 1
            continue

        tags_updated = False
        did_network_call = False
        site = detect_site_for_post(json_file, post, cfg["default_site"])

        if cfg["update_jsons"]:
            post_id = extract_post_id(json_file, post)
            if post_id:
                try:
                    remote_data = fetch_remote_json(session, site, post_id)
                    did_network_call = True
                    remote_post = unwrap_post(remote_data)
                    if tags_have_changed(post.get("tags"), remote_post.get("tags")):
                        with open(json_file, 'w', encoding='utf-8') as f:
                            json.dump(remote_data, f, indent=2, ensure_ascii=False)
                        post = remote_post
                        site = detect_site_for_post(json_file, post, cfg["default_site"])
                        tags_updated = True
                        stats["json_updated"] += 1
                    else:
                        stats["json_unchanged"] += 1
                except Exception as e:
                    did_network_call = True
                    tqdm.write(f"[Warning] Could not update {os.path.basename(json_file)} ({site}/posts/{post_id}): {e}")
                    stats["json_failed"] += 1
            else:
                tqdm.write(f"[Warning] Could not determine post ID for {json_file}, skipping update.")
                stats["json_failed"] += 1

        if cfg["process_media"]:
            if not matches_criteria(post, cfg["tags"], cfg["ratings"]):
                if did_network_call:
                    time.sleep(0.6)
                continue

            image_id = extract_post_id(json_file, post)
            if not image_id:
                tqdm.write(f"[Warning] Missing post ID in {json_file}, skipping media.")
                continue

            site_prefix = site_to_prefix(site)
            image_url, image_ext = extract_file_info(post)
            image_filename = f"{site_prefix}_{image_id}.{image_ext}" if image_ext else None
            txt_filename = f"{site_prefix}_{image_id}.txt"

            image_exists = bool(image_filename and os.path.exists(os.path.join(output_dir, image_filename)))
            txt_exists = os.path.exists(os.path.join(output_dir, txt_filename))

            should_download_image = bool(image_url) and (not cfg["skip_existing_files"] or not image_exists)
            should_write_txt = (not cfg["skip_existing_files"] or not txt_exists or tags_updated)

            if not should_download_image and not should_write_txt:
                stats["skipped"] += 1
                if did_network_call:
                    time.sleep(0.6)
                continue

            if should_download_image:
                try:
                    if save_image(session, image_url, output_dir, image_filename):
                        stats["images_downloaded"] += 1
                        did_network_call = True
                except Exception as e:
                    did_network_call = True
                    tqdm.write(f"[Warning] Failed to download image for {site_prefix}_{image_id}: {e}")
                    stats["images_failed"] += 1
            elif not image_url and not image_exists:
                tqdm.write(f"[Warning] No image URL available for post {site_prefix}_{image_id}.")

            if should_write_txt:
                save_tags(
                    post.get("tags"),
                    output_dir,
                    txt_filename,
                    post.get("rating"),
                    cfg["add_ratings_to_txt"],
                    cfg["format_tags"],
                    cfg["escape_brackets"],
                    cfg["categories_to_ignore"],
                    cfg["artist_prefix"],
                )
                stats["txt_written"] += 1

        if did_network_call:
            time.sleep(0.8)

    print("\nProcessing complete.")
    if cfg["update_jsons"]:
        print(f"JSONs -> Updated: {stats['json_updated']}, Unchanged: {stats['json_unchanged']}, Failed: {stats['json_failed']}")
    if cfg["process_media"]:
        print(f"Media -> Images downloaded: {stats['images_downloaded']}, Image errors: {stats['images_failed']}, TXT files written: {stats['txt_written']}, Skipped: {stats['skipped']}")


if __name__ == "__main__":
    main()
