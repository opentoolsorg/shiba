---
title: Create images, videos and documents
description: Make an image, video, report, web page, spreadsheet, slide deck, Word document or chart from a Chat message, and find it later in Outputs.
---

Ask Chat for a file and get it back in the same conversation. You can also make images in **Outputs** and make images or videos from Slack. The files are private to you.

## Create a file in Chat

1. Write what you want. Include the length, the audience and the parts that you need.
2. Select **Add to message** (the plus button).
3. Under **Create one output, this message only**, choose **Image**, **Video**, **Report**, **Page**, **Spreadsheet**, **Slides**, **Document** or **Chart**.
4. To let Chat use sources, also turn on **Web** or **Knowledge**.
5. Send the message.

Your choice applies to one message. If you choose nothing, Chat answers in text. **Web** and **Knowledge** stay on until you turn them off.

An employee's own chat does not have these options yet. Use a chat that is not with one employee.

Examples:

- **Report**, with **Web** on: "Write a two-page brief on heat pump adoption in Europe since 2022, with sources."
- **Page**: "A one-page launch announcement for our spring workshop, with a schedule table."
- **Spreadsheet**: "A quarterly budget with one sheet per team and a totals row that sums each column."
- **Slides**: "A six-slide project kickoff deck with goals, a timeline table and a chart of the budget split."

## What you get

| Type | File | Limits |
| --- | --- | --- |
| Report | `.md` | 128 KB, up to 32 sources |
| Page | `.html` | 128 KB, up to 8 charts |
| Spreadsheet | `.xlsx` | 5 MB, 12 sheets, 60,000 cells in all. Each sheet: 5,000 rows and 60 columns. |
| Slides | `.pptx` | 5 MB, 40 slides |
| Document | `.docx` | 5 MB, 400 blocks, such as headings, paragraphs and tables |
| Chart | `.svg` | 50 categories and 8 series, or 12 slices for a pie chart |
| Image | `.jpg` or `.png` | One image from a description of up to 2,000 characters |
| Video | `.mp4` | 3 to 8 seconds, up to 50 MB |

Only a video needs your approval, because it can cost money. The other files need no approval.

Check the content before you use it. Shiba does not check facts, sums or sources.

### Reports

Sources that you give or that Chat finds are cited as [1], [2] and listed at the end. Select **Read report** to open the full text, or **Download** to save it.

### Pages

A page is one static HTML file. It cannot have scripts, forms, frames, outside styles, outside fonts or outside images. The preview runs in a sandbox. If your workspace has a [brand kit](/docs/workspace-behaviour/#brand-kit), the page uses its colors, font and logo.

This page is a private file, not a public website. To host a site at a link, see [Hosted pages](/docs/hosted-pages/).

### Spreadsheets

A spreadsheet can hold text, numbers, dates, true or false values and formulas. Your spreadsheet app calculates the formulas when you open the file. Another tool can show an empty cell until then.

Shiba refuses formulas that reach outside the workbook. Examples are links to other workbooks and functions such as `WEBSERVICE`, `HYPERLINK` and `IMPORTDATA`.

### Slides and Word documents

Slides are 16:9. They can have titles, bullets, images, tables and charts. Word documents can have headings, lists, tables, images, charts and page breaks. You can edit the charts in Office.

Images must be PNG or JPEG files that you can already open in Shiba. You can use up to 12 images in one file, each up to 4 MB.

## Create an image in Outputs

1. Open **Files → Outputs**.
2. Under **Create an image**, describe the image.
3. Choose a **Style**, or keep **Choose for me**.
4. Choose a **Shape**.
5. Select **Create image**.

| Shape | Size in pixels |
| --- | --- |
| Square, 1:1 | 1024 × 1024 |
| Wide, 16:9 | 1024 × 576 |
| Tall, 9:16 | 576 × 1024 |
| Landscape, 4:3 | 1024 × 768 |
| Portrait, 3:4 | 768 × 1024 |

The styles are Flux Schnell, Lucid Origin, Phoenix and SDXL Lightning. With **Choose for me**, a square image uses Flux Schnell and other shapes use Lucid Origin. Flux Schnell makes square images only.

Cloudflare runs these models and can retire one. If a style stops working, choose another one. The current list is on Cloudflare's [model page](https://developers.cloudflare.com/workers-ai/models/).

Images use Workers AI in the Cloudflare account of your installation. You do not need a key of your own.

## Create a video

**Warning:** A video uses your own Google account and can cost money. Google can charge you even if the video fails or takes too long. Check your Google account before you try again.

Before you start:

- The person who hosts Shiba must [turn on video](#turn-on-video).
- You must connect a Google API key in **Settings → Providers**.

Then:

1. In Chat, choose **Video** under **Create one output, this message only**. You can also select **Create in Chat** in **Outputs**.
2. Describe the video. Say the length, from 3 to 8 seconds, and the shape: 16:9, 9:16 or 1:1. The default is 8 seconds and 16:9.
3. Read the approval and confirm it. Nothing is made before you approve.

You can also start from your own images or videos:

| Mode | What you give | What it does |
| --- | --- | --- |
| `text-to-video` | A description only | Makes a video from the description. This is the default. |
| `image-to-video` | One image | Animates the image. |
| `reference-to-video` | One to three images | Keeps the same character or subject. |
| `motion-control` | One image and one video | Copies the motion of the video onto the image. |
| `video-editing` | One video | Changes the video as you describe. |

You must own each source file, and it must be in the same workspace. Images must be PNG or JPEG, up to 10 MB. Videos must be MP4, up to 50 MB. Your Google account decides which modes work and how good the result is.

## Generate media in Slack

Mention Shiba in a channel, or send it a direct message:

```text
generate image a quiet coastal town at sunrise
generate video a paper boat on a slow river
```

Shiba posts the result in the same thread. A video is always eight seconds long.

In a [channel where an employee answers](/docs/slack-employees/#let-it-answer-a-channel-of-the-shared-app), the employee gets this message as a question. Use another channel or a direct message to the shared app.

| Slack setup | Image | Video |
| --- | --- | --- |
| Bot token set by the host | Works. The image is not in **Outputs**. | Not available |
| Installed by a workspace owner in Shiba | You must link your Slack user. The image is also in **Outputs**. | You must link your Slack user and connect a Google API key. |

To link your Slack user, follow the steps in [Slack setup](/docs/slack-setup/#link-your-slack-user). Both setups need the Slack permission `files:write`. See [Attach result files](/docs/slack-setup/#attach-result-files).

To start a video, select **Generate video** on the card within ten minutes. Only the person who asked can confirm it, and they must be in `SLACK_APPROVERS`.

**Warning:** Everyone in the conversation can see the file. Do not use private details in a channel. See [how files reach Slack](/docs/slack/#get-files-back-in-the-thread).

## Find your files in Outputs

Open **Files → Outputs**. Filter by **Images**, **Videos**, **Documents** or **Run deliverables**. Outputs also shows images and videos that your workspace shares.

The list shows the newest 40 files and the newest 20 run archives. Older generated files stay in **Files**. Run archives expire. The generated files do not.

## Turn on video

This part is for the person who hosts Shiba. Set these values and deploy again:

```text
SHIBA_VIDEO_GENERATION=1
SHIBA_VIDEO_BACKEND=google
```

- **With Wrangler,** set them under `vars` in `apps/backend/wrangler.jsonc`.
- **With bootstrap,** these names in `.env` have no effect in this version. First add them to `OPERATOR_VARS` in `scripts/stage-config.ts`. See [Where to put a setting](/docs/configuration/#where-to-put-a-setting).

Video also needs the `ARTIFACTS` storage binding, the database, and `MODEL_CREDENTIAL_KEY` to store each person's Google key. If something is missing, **Outputs** says why.

Images need the `AI` binding and the `FILES` or `ARTIFACTS` storage binding. See [Setup walkthrough](/docs/onboarding/).

## HTTP API

These routes need a signed-in Shiba session.

| Method and path | What it does |
| --- | --- |
| `GET /api/outputs` | Lists your outputs, newest first. |
| `GET /api/outputs/media-options` | Lists image styles, image shapes, and the video modes and shapes that you can use. |
| `POST /api/outputs/images` | Creates an image. Returns 201 with `artifactId` and `downloadPath`. |
| `GET /api/files/:id/download` | Returns the file. HTML, SVG, XML and Markdown files always download. Other files open in the browser. |
| `GET /api/files/:id/preview` | Shows a page made in Chat, inside a sandbox. Other files return 404. |

To filter the list, add `type`:

| `type` | Returns |
| --- | --- |
| `image`, `video` | Images or MP4 videos |
| `document` | Files made in Chat. Each one has a `documentKind`: `report`, `page`, `spreadsheet`, `presentation`, `document` or `chart`. Files that you upload are not included. |
| `archive` | Run archives |
| `output` | Everything except run archives |

To create an image, send this body. `model` and `aspectRatio` are optional.

```json
{
  "prompt": "A coastal town",
  "model": "@cf/leonardo/lucid-origin",
  "aspectRatio": "16:9"
}
```

A generated image or video has a `media` object with details such as the style, prompt and size. An uploaded file has none.

### Use from MCP

- **Images:** `generate_image` works. It returns a storage key, and the image does not show in **Outputs**.
- **Videos:** `generate_video` always returns `approval_required`. Start the video in Chat, where a person can approve the cost.

## Related

- [Files and revisions](/docs/artifacts/): get files from a task and ask for changes.
- [Hosted pages](/docs/hosted-pages/): open a small website at a Shiba link.
- [Workspace behaviour and brand](/docs/workspace-behaviour/): set the colors, font and logo.
- [Slack](/docs/slack/): ask for work from Slack.
