import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import slugify from 'slugify';
import { Movie } from './entities/movie.entity';
import { MovieFile, SourceType} from './entities/movie-file.entity';
import { Category } from '../categories/entities/category.entity';
import { CreateMovieDto } from './dto/create-movie.dto';
import { CreateMovieFileDto } from './dto/create-movie-file.dto';
import { Isuccess } from '../utils/success-response-interface';
import { Conflict } from '../utils/conflict';
import { MovieCategory } from './entities/movie-category.entity';
import { User } from '../users/entities/user.entity';
import { UpdateMovieFileDto } from './dto/update-movie-file.dto';
import { UpdateMovieDto } from './dto/update-movie.dto';
import { CreateReviewDto } from './dto/create-review.dto';
import { Reviews } from './entities/reviews.entity';
import { R2Service } from '../utils/r2.service';
import { reviewItems } from '../utils/Custom Types/review-item.type';
import { MovieCast } from './entities/movie-cast.entity';
import { CreateMovieCastDto } from './dto/create-movie-cast.dto';
import { Actor } from '../users/entities/actors.entity';
import { TmdbService } from '../utils/TMDB.service';
import { isUUID } from 'class-validator';
import { CompleteFileUploadDto } from './dto/complete-file-upload.dto';
import { StartFileUploadDto } from './dto/start-file-upload.dto';

@Injectable()
export class MoviesService {
  constructor(
    @InjectRepository(Movie)
    private readonly movieRepo: Repository<Movie>,
    @InjectRepository(MovieFile)
    private readonly movieFileRepo: Repository<MovieFile>,
    @InjectRepository(Category)
    private readonly categoryRepo: Repository<Category>,
    @InjectRepository(MovieCategory)
    private readonly movieCategoryRepo: Repository<MovieCategory>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(MovieCast)
    private readonly movieCastRepo: Repository<MovieCast>,
    @InjectRepository(Actor)
    private readonly actorRepo: Repository<Actor>,
    @InjectRepository(Reviews)
    private readonly reviewRepo: Repository<Reviews>,
    private readonly conflict: Conflict,
    private readonly r2Service: R2Service,
    private readonly tmdbService: TmdbService
  ) { }

  async create(
    dto: CreateMovieDto,
    userId: string,
    poster?: Express.Multer.File,
  ): Promise<Isuccess> {
    const categories = await this.categoryRepo.find({
      where: { id: In(dto.category_ids) },
    });
    if (categories.length !== dto.category_ids.length) {
      throw new BadRequestException('One or more category_ids are invalid');
    }
    const slug = slugify(dto.title, { lower: true, strict: true });
    await this.conflict.mustBeUnique({ slug }, this.movieRepo, 'Movie', 'title');

    const user = await this.conflict.mustExist({ id: userId }, this.userRepo, 'User', 'id') as User

    const movie = this.movieRepo.create({
      title: dto.title,
      slug,
      description: dto.description,
      release_year: dto.release_year,
      duration_minutes: dto.duration_minutes,
      subscription_type: dto.subscription_type,
      poster_url: poster ? await this.r2Service.upload(poster, 'posters') : undefined,
      created_by: user,
      rating: dto.rating
    });

    const savedMovie = await this.movieRepo.save(movie);

    const movieCategories = categories.map((category) =>
      this.movieCategoryRepo.create({ movie: savedMovie, category }),
    );
    await this.movieCategoryRepo.save(movieCategories);

    return {
      statusCode: 201,
      message: 'Movie has been created successfully',
      data: { ...savedMovie, categories },
    };
  }

  async findShareData(slug: string): Promise<Isuccess> {
    let movie = await this.movieRepo.findOne({
      where: { slug },
      select: { id: true, slug: true, title: true, description: true, poster_url: true, release_year: true }
    });

    if (!movie) throw new NotFoundException(`Movie with this slug is not found`);

    return {
      statusCode: 200,
      message: "Movie data to share",
      data: movie
    }
  }

  async findAll(
    page = 1,
    limit = 20,
    category?: string,
    search?: string,
    subscription_type?: string,
  ): Promise<Isuccess> {
    const qb = this.movieRepo
      .createQueryBuilder('movie')
      .leftJoinAndSelect('movie.movie_categories', 'movie_category')
      .leftJoinAndSelect('movie_category.category', 'category');

    if (category) {
      qb.andWhere('category.slug = :category', { category });
    }
    if (search) {
      qb.andWhere('movie.title ILIKE :search', { search: `%${search}%` });
    }
    if (subscription_type) {
      qb.andWhere('movie.subscription_type = :subscription_type', { subscription_type });
    }

    qb.skip((page - 1) * limit).take(limit);
    qb.orderBy('movie.created_at', 'DESC');

    const [movies, total] = await qb.getManyAndCount();

    return {
      statusCode: 200,
      message: 'Movies list',
      data: {
        movies,
        pagination: { total, page, limit, pages: Math.ceil(total / limit) },
      },
    };
  }

  async findAllForAdmin(
    page = 1,
    limit = 10,
    search?: string,
    subscription_type?: string,
    sortBy: string = 'created_at',
    sortOrder: 'ASC' | 'DESC' = 'DESC',
  ): Promise<Isuccess> {
    const qb = this.movieRepo
      .createQueryBuilder('movie')
      .leftJoin('movie.reviews', 'review')
      .leftJoin('movie.created_by', 'created_by')
      .leftJoin('movie.movie_categories', 'movie_category')
      .leftJoin('movie_category.category', 'category')
      .select([
        'movie.id AS id',
        'movie.title AS title',
        'movie.slug AS slug',
        'movie.release_year AS release_year',
        'movie.subscription_type AS subscription_type',
        'movie.view_count AS view_count',
        'movie.created_at AS created_at',
        'created_by.username AS created_by',
      ])
      .addSelect('COUNT(DISTINCT review.id)', 'review_count')
      .groupBy('movie.id')
      .addGroupBy('created_by.id');

    // Filters
    if (search) {
      qb.andWhere('movie.title ILIKE :search', { search: `%${search}%` });
    }
    if (subscription_type) {
      qb.andWhere('movie.subscription_type = :subscription_type', { subscription_type });
    }

    // Dynamic Sorting
    const allowedSortFields: Record<string, string> = {
      title: 'movie.title',
      created_at: 'movie.created_at',
      release_year: 'movie.release_year',
      view_count: 'movie.view_count',
      review_count: 'review_count',
    };

    const sortColumn = allowedSortFields[sortBy] || 'movie.created_at';
    qb.orderBy(sortColumn, sortOrder);

    // Pagination & Execution
    const total = await qb.getCount();
    const rawMovies = await qb
      .offset((page - 1) * limit)
      .limit(limit)
      .getRawMany();

    const movies = rawMovies.map((m) => ({
      ...m,
      review_count: Number(m.review_count || 0),
    }));

    return {
      statusCode: 200,
      message: 'All movies',
      data: {
        movies,
        total,
        pagination: {
          total,
          page,
          limit,
          pages: Math.ceil(total / limit),
        },
      },
    };
  }
  async findBySlug(slug: string, canWatch: boolean): Promise<Isuccess> {
    const movie = await this.movieRepo.findOne({
      where: { slug },
      relations: {
        movie_categories: {
          category: true
        },
        files: true,
        reviews: {
          user: true
        },
        movieCasts: {
          actor: true
        }
      },
    }) as Movie;

    if (!movie) throw new BadRequestException('Movie not found');


    let sumOfRating: number = 0;
    let items: Partial<reviewItems>[] = [];

    movie.reviews.forEach((review) => {
      sumOfRating += review.rating;
      let item: Partial<reviewItems> = {
        id: review.id,
        user: {
          id: review.user.id,
          avatar_url: review.user.avatar_url,
          username: review.user.username,
        },
        rating: review.rating,
        comment: review.comment,
        created_at: review.created_at
      };
      items.push(item);
    });

    let total_review: number = movie.reviews.length;
    let average_rating: number = total_review !== 0 ? sumOfRating / total_review : 0;

    const allowed = movie.subscription_type === 'free' || canWatch;
    let actors: object[] = [];
    let movieCast: MovieCast[] = movie.movieCasts.sort((a, b) => a.castOrder - b.castOrder);

    movieCast.forEach((mcast) => {
      let actor = {
        characterName: mcast.characterName,
        castOrder: mcast.castOrder,
        actor: {
          id: mcast.actor.id,
          tmdbId: mcast.actor.tmdbId,
          name: mcast.actor.name,
          profilePath: mcast.actor.profilePath
        }
      };
      actors.push(actor);
    })
    const data = {
      id: movie?.id,
      title: movie?.title,
      slug: movie?.slug,
      description: movie?.description,
      release_year: movie?.release_year,
      duration_minutes: movie?.duration_minutes,
      poster_url: movie?.poster_url,
      rating: movie.rating,
      subscription_type: movie.subscription_type,
      view_count: movie.view_count,
      tmdbId: movie.tmdbId,
      categories: movie.movie_categories.map((item) => item.category.name),
      files: allowed ? movie.files : { message: "Activate subscription plan to watch the movie" },
      actors,
      reviews: {
        average_rating,
        count: total_review,
        items
      }
    };

    // increment view count
    // await this.movieRepo.increment({ id: movie.id }, 'view_count', 1);
    await this.movieRepo.update({ id: movie.id }, {
      view_count: movie.view_count + 1
    });

    return {
      statusCode: 200,
      message: 'Movie details',
      data
    };
  }

  async update(
    id: string,
    dto: UpdateMovieDto,
    poster?: Express.Multer.File,
  ): Promise<Isuccess> {
    const movie = (await this.conflict.mustExist({ id }, this.movieRepo, 'Movie', 'ID')) as Movie;

    const updateData: Partial<Movie> = {
      title: dto.title ?? movie.title,
      description: dto.description ?? movie.description,
      release_year: dto.release_year ?? movie.release_year,
      duration_minutes: dto.duration_minutes ?? movie.duration_minutes,
      subscription_type: dto.subscription_type ?? movie.subscription_type,
      rating: dto.rating ?? movie.rating
    };

    if (dto.title) {
      const slug = slugify(dto.title, { lower: true, strict: true });
      await this.conflict.mustBeUniqueOnUpdate(id, { slug }, this.movieRepo, 'Movie', 'title');
      updateData.slug = slug;
    }

    if (poster) {
      updateData.poster_url = await this.r2Service.upload(poster, 'posters');
      if (movie.poster_url) {
        await this.r2Service.delete(movie.poster_url);
      }
    }

    if (dto.category_ids) {
      const categories = await this.categoryRepo.find({ where: { id: In(dto.category_ids) } });
      if (categories.length !== dto.category_ids.length) {
        throw new BadRequestException('One or more category_ids are invalid');
      }

      await this.movieCategoryRepo.delete({ movie })
      categories.map(async (category) => {
        let movieCategory = await this.movieCategoryRepo.create({
          movie,
          category
        });
        await this.movieCategoryRepo.save(movieCategory)
      })
    }

    await this.movieRepo.update(id, updateData);
    const updated = await this.movieRepo.findOne({ where: { id }, relations: { movie_categories: true } }) as Movie;

    return {
      statusCode: 200,
      message: 'Movie has been updated successfully',
      data: updated,
    };
  }

  async remove(id: string): Promise<Isuccess> {
    const movie = await this.conflict.mustExist({ id }, this.movieRepo, 'Movie', 'ID') as Movie;
    if (movie.poster_url) {
      await this.r2Service.delete(movie.poster_url);
    }
    await this.movieRepo.delete({ id });

    return {
      statusCode: 200,
      message: 'Movie has been deleted successfully',
      data: {},
    };
  }

  // --- Movie files/urls ---

  async addFile(
    movieId: string,
    dto: CreateMovieFileDto,
  ): Promise<Isuccess> {
    const movie = await this.conflict.mustExist({ id: movieId }, this.movieRepo, 'Movie', 'ID') as Movie;

    let { external_url, quality, source_type, language } = dto;
    let file_url: string | undefined = undefined;

    if (source_type === SourceType.uploaded) throw new BadRequestException("Video file uploads should be handled with multipart upload endpoint");

    if (source_type === SourceType.external) {
      if (!external_url) throw new BadRequestException("External url is required");
    };
    const movieFile = this.movieFileRepo.create({
      movie,
      external_url,
      file_url,
      quality,
      language: language ?? 'uz',
      source_type
    });
    const saved = await this.movieFileRepo.save(movieFile);

    return {
      statusCode: 201,
      message: 'Movie file has been uploaded successfully',
      data: saved
    };
  }


  async updateFile(id: string, dto: UpdateMovieFileDto): Promise<Isuccess> {
    const movieFile = await this.conflict.mustExist({ id }, this.movieFileRepo, "Movie File", 'ID') as MovieFile

    let updatedData: Partial<MovieFile> = {
      language: dto?.language,
      quality: dto?.quality,
    }

    await this.movieFileRepo.update({ id }, updatedData);

    let movieWithFile = await this.movieFileRepo.findOne({
      where: { id }
    }) as MovieFile

    return {
      statusCode: 200,
      message: "Movie File has been updated successfully",
      data: movieWithFile
    }
  }
  async removeFile(fileId: string): Promise<Isuccess> {
    const movieFile = await this.conflict.mustExist({ id: fileId }, this.movieFileRepo, 'MovieFile', 'ID') as MovieFile;
    if (movieFile.file_url) {
      await this.r2Service.delete(movieFile.file_url);
    }
    await this.movieFileRepo.delete({ id: fileId });

    return {
      statusCode: 200,
      message: 'Movie file has been deleted successfully',
      data: {},
    };
  }

  async startFileUpload(movieId: string, dto: StartFileUploadDto) {
    await this.conflict.mustExist({ id: movieId }, this.movieRepo, 'Movie', 'ID');

    if (!['video/mp4', 'video/webm', 'video/quicktime'].includes(dto.contentType))
      throw new BadRequestException('Only MP4, WEBM, or MOV videos are allowed');
    if (dto.size > 5 * 1024 * 1024 * 1024)
      throw new BadRequestException('File too large');

    const PART_SIZE = 50 * 1024 * 1024;
    const partCount = Math.ceil(dto.size / PART_SIZE);
    const data = await this.r2Service.startMultipart('movies', dto.filename, dto.contentType, partCount);

    return { statusCode: 201, message: 'Upload started', data: { ...data, partSize: PART_SIZE } };
  }

  async completeFileUpload(
    movieId: string,
    dto: CompleteFileUploadDto,
  ) {
    const movie = await this.conflict.mustExist({ id: movieId }, this.movieRepo, 'Movie', 'ID') as Movie;
    if (!dto.key.startsWith('movies/')) throw new BadRequestException('Invalid key');

    const file_url = await this.r2Service.completeMultipart(dto.key, dto.uploadId, dto.parts);

    const saved = await this.movieFileRepo.save(
      this.movieFileRepo.create({
        movie, file_url, quality: dto.quality,
        language: dto.language ?? 'uz', source_type: SourceType.uploaded,
      }),
    );

    return {
      statusCode: 201,
      message: 'Movie file has been uploaded successfully',
      data: saved
    };
  }

  async abortFileUpload(key: string, uploadId: string) {
    await this.r2Service.abortMultipart(key, uploadId);
    return { statusCode: 200, message: 'Upload aborted', data: {} };
  }

  // Reviews
  async createReview(userId: string, movieId: string, dto: CreateReviewDto): Promise<Isuccess> {

    let user = await this.conflict.mustExist({ id: userId }, this.userRepo, "User", "ID") as User;

    let movie = await this.conflict.mustExist({ id: movieId }, this.movieRepo, 'Movie', 'ID') as Movie;

    let { rating, comment } = dto;

    let review = this.reviewRepo.create({
      comment,
      rating,
      user,
      movie
    });


    let savedReview = await this.reviewRepo.save(review);

    let data = {
      id: savedReview.id,
      user: {
        id: user.id,
        avatar_url: user.avatar_url,
        username: user.username
      },
      movie_id: movie.id,
      rating,
      comment,
      created_at: savedReview.created_at
    };

    return {
      statusCode: 201,
      message: "Review added sucsessfully",
      data
    }
  }

  async deleteReview(userId: string, movieId: string, reviewId: string): Promise<Isuccess> {

    let movie = await this.conflict.mustExist({ id: movieId }, this.movieRepo, 'Movie', "ID") as Movie;

    let review = await this.reviewRepo.findOne({
      where: { id: reviewId },
      relations: {
        user: true,
        movie: true
      }
    });

    if (!review) throw new NotFoundException("Review with this ID  is not found");
    if (review.movie.id !== movieId) throw new BadRequestException("You have no review for this movie");

    await this.reviewRepo.delete({ id: reviewId });
    return {
      statusCode: 200,
      message: "Review deleted successfully",
      data: {}
    }
  }


  // Add an actor
  async addActor(movieId: string, data: CreateMovieCastDto): Promise<Isuccess> {
    let { tmdbId, characterName, castOrder } = data;
    let movie = await this.conflict.mustExist({ id: movieId }, this.movieRepo, 'Movie', "ID") as Movie;

    let actor = await this.actorRepo.findOne({
      where: {
        tmdbId
      }
    });

    if (!actor) {
      const actorFromTmdb = await this.tmdbService.getPerson(tmdbId);
      let { adult, biography, birthday, deathday, gender, id, name, placeOfBirth, profilePath } = actorFromTmdb;

      actor = await this.actorRepo.create({
        adult,
        biography,
        birthday,
        deathday,
        gender,
        name,
        placeOfBirth,
        profilePath,
        tmdbId
      })

      await this.actorRepo.save(actor)
    }

    let existed = await this.movieCastRepo.findOne({
      where: {
        movie: {
          id: movieId
        },
        actor: {
          id: actor?.id
        }
      },
      relations: {
        movie: true,
        actor: true
      }
    });

    if (existed) throw new BadRequestException("Actor already exists in this movie");

    let movieCast = this.movieCastRepo.create({
      actor,
      movie,
      castOrder,
      characterName
    });

    let savedMovieCast = await this.movieCastRepo.save(movieCast);

    return {
      statusCode: 200,
      message: "Actor added to the movie",
      data: {
        actorId: savedMovieCast.actor.id
      }
    }
  }


  // Add actors at once
  async addActors(movieId: string, items: CreateMovieCastDto[]): Promise<Isuccess> {
    let movie = await this.conflict.mustExist({ id: movieId }, this.movieRepo, 'Movie', "ID") as Movie;

    let results: { tmdbId: number; status: 'added' | 'skipped' | 'failed'; actorId?: string; reason?: string }[] = [];

    for (const item of items) {
      const { tmdbId, characterName, castOrder } = item;
      try {
        let actor = await this.actorRepo.findOne({ where: { tmdbId } });

        if (!actor) {
          const actorFromTmdb = await this.tmdbService.getPerson(tmdbId);

          const { adult, biography, birthday, deathday, gender, name, placeOfBirth, profilePath } = actorFromTmdb;

          actor = this.actorRepo.create({
            adult, biography, birthday, deathday, gender, name, placeOfBirth, profilePath, tmdbId,
          });
          await this.actorRepo.save(actor);
        }

        const existed = await this.movieCastRepo.findOne({
          where: { movie: { id: movieId }, actor: { id: actor.id } },
          relations: { movie: true, actor: true },
        });

        if (existed) {
          results.push({ tmdbId, status: 'skipped', reason: 'Actor already in this movie' });
          continue;
        }

        const movieCast = this.movieCastRepo.create({ actor, movie, castOrder, characterName });
        const saved = await this.movieCastRepo.save(movieCast);

        results.push({ tmdbId, status: 'added', actorId: saved.actor.id });
      } catch (err) {
        results.push({ tmdbId, status: 'failed', reason: 'Unknown error' });
      }
    }

    return {
      statusCode: 200,
      message: 'Bulk actor add complete',
      data: { results },
    };
  }


  // Connect movie to TMDB
  async connectTmdbMovie(
    movieId: string,
    tmdbId: number,
  ): Promise<Isuccess> {

    await this.conflict.mustExist({ id: movieId }, this.movieRepo, 'Movie', 'ID');

    await this.movieRepo.update({ id: movieId }, {
      tmdbId
    })

    return {
      statusCode: 200,
      message: 'Movie successfully connected to TMDB',
      data: {}
    };
  }

  async getTmdbCast(movieId: string) {

    const movie = await this.conflict.mustExist({ id: movieId }, this.movieRepo, 'MOvie', 'ID') as Movie;

    if (!movie.tmdbId) {
      throw new BadRequestException(
        'Movie is not connected to TMDB',
      );
    }

    return this.tmdbService.getMovieCast(movie.tmdbId);
  };

  // Suggestion list
  async getSuggestion(movieIds: string[]): Promise<Isuccess> {
    let suggestedMovies: Partial<Movie>[] = [];
    for (let id of movieIds) {
      if (!isUUID(id)) throw new BadRequestException("Invalid movie id.");
      let movie = await this.movieRepo.findOne({
        where: { id },
        select: {
          id: true,
          title: true,
          release_year: true,
          poster_url: true,
          subscription_type: true,
          slug: true
        }
      });
      if (!movie) throw new NotFoundException(`Movie with this ${id} is not found`);
      suggestedMovies.push(movie);
    }
    return {
      statusCode: 200,
      message: "Suggested movies before Spiderman: Brand New Day",
      data: suggestedMovies
    }
  }
}